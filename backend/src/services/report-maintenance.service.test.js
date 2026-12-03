import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import xlsx from "xlsx";
import { buildPublishedSheet } from "../../../shared/campaignSpreadsheet.js";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/report-archive-test",
    JWT_SECRET: "report-archive-test",
    REDIS_HOST: "127.0.0.1", REDIS_PORT: "6379", REDIS_PASSWORD: "test",
    CLOUDINARY_CLOUD_NAME: "archive-test", CLOUDINARY_API_KEY: "test", CLOUDINARY_API_SECRET: "test-key",
    USE_CLOUDINARY: "true", AUDIT_SIGNING_KEY: "", DOTENV_CONFIG_QUIET: "true",
});

const { default: cloudinary } = await import("../config/cloudinary.config.js");
const { default: Campaign } = await import("../models/campaign.model.js");
const { default: CampaignChunk } = await import("../models/campaignSpreadsheet.model.js");
const { default: Filtering, NumberFilterRowChunk: FilterChunk } = await import("../models/number-filter-request.model.js");
const { loadSpreadsheetRows, saveSpreadsheetRows } = await import("../helpers/spreadsheet-storage.js");
const { deleteCampaign, downloadRecipientReport } = await import("../controllers/campaign.controller.js");
const { getFilteringRequest } = await import("../controllers/number-filtering.controller.js");
const { archiveOldReportRows, cleanOrphanCampaignReportChunks } = await import("./report-maintenance.service.js");
const { storeReportRowsArchive } = await import("./report-archive-storage.js");

const oid = () => new mongoose.Types.ObjectId();
const now = new Date();
const past = days => new Date(now.getTime() - days * 86_400_000);
let mongo;

before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
});
beforeEach(async () => {
    for (const model of [Campaign, CampaignChunk, Filtering, FilterChunk]) await model.deleteMany({});
});
after(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
});

function mockArchiveStorage(t, { corrupt = false } = {}) {
    const files = new Map();
    t.mock.method(cloudinary.uploader, "upload_stream", ({ public_id, resource_type, type, overwrite }, done) => {
        assert.equal(resource_type, "raw");
        assert.equal(type, "authenticated");
        assert.equal(overwrite, false);
        return new Writable({
            write(bytes, encoding, callback) {
                files.set(public_id, Buffer.from(bytes));
                callback();
            },
            final(callback) {
                done(null, { public_id });
                callback();
            },
        });
    });
    t.mock.method(cloudinary.utils, "private_download_url", (file, format, { type }) => {
        assert.equal(type, "authenticated");
        return "https://storage.test/" + encodeURIComponent(file);
    });
    t.mock.method(globalThis, "fetch", async (url) => {
        const data = files.get(decodeURIComponent(new URL(url).pathname.slice(1)));
        return new Response(corrupt ? JSON.stringify("corrupt") : data, { status: data ? 200 : 404 });
    });
}

function response() {
    return { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; }, setHeader() {}, send(body) { this.body = body; } };
}

async function campaignFixture(id, { publishedAt = past(95), updatedAt = publishedAt } = {}) {
    const rows = [
        { rowNumber: 1, phoneNumber: "919111111111", status: "delivered", billingAction: "keep" },
        { rowNumber: 2, phoneNumber: "919222222222", status: "failed", billingAction: "refund" },
    ];
    const sheet = buildPublishedSheet(rows);
    const ownerId = oid();
    await mongoose.connection.db.collection("users").insertOne({
        _id: ownerId, username: "archive-owner-" + ownerId, email: ownerId + "@example.test", role: "User",
    });
    await Campaign.collection.insertOne({
        _id: id, userId: ownerId, status: "completed", maskReportNumbers: false, updatedAt,
        publishedSpreadsheet: { columns: sheet.columns, publishedAt, summary: { total: 2 } },
    });
    await CampaignChunk.collection.insertMany([
        { campaignId: id, kind: "published", chunkIndex: 0, rows: [sheet.rows[0]] },
        { campaignId: id, kind: "published", chunkIndex: 1, rows: [sheet.rows[1]] },
        { campaignId: id, kind: "draft", chunkIndex: 0, rows },
    ]);
    return { rows, ownerId };
}

test("old reports remain downloadable and editable through the existing readers after archival", async (t) => {
    mockArchiveStorage(t);
    const campaignId = oid();
    const fixture = await campaignFixture(campaignId);
    const recentlyEdited = oid();
    await campaignFixture(recentlyEdited, { updatedAt: past(1) });
    const requestId = oid();
    const userId = oid();
    const filteringRows = fixture.rows.map(({ rowNumber, phoneNumber }) => ({ rowNumber, phoneNumber }));
    await Filtering.collection.insertOne({
        _id: requestId, userId, status: "PUBLISHED", publishedAt: past(91), updatedAt: past(91),
        submittedRowCount: 2, publishedRowCount: 2, chargeTransactionId: oid(),
    });
    await FilterChunk.collection.insertMany(["submitted", "draft", "published"].map(kind => ({
        requestId, kind, chunkIndex: 0, rows: filteringRows,
    })));

    assert.deepEqual(await archiveOldReportRows({ now }), { archived: 5, failed: 0 });
    assert.equal(await CampaignChunk.countDocuments({ campaignId, rows: { $exists: true } }), 0);
    assert.equal(await CampaignChunk.countDocuments({ campaignId: recentlyEdited, rows: { $exists: true } }), 3);
    assert.equal(await FilterChunk.countDocuments({ requestId, rows: { $exists: true } }), 0);
    assert.equal((await Campaign.findById(campaignId).lean()).publishedSpreadsheet.summary.total, 2);
    assert.equal((await Filtering.findById(requestId).lean()).publishedRowCount, 2);
    assert.deepEqual(await archiveOldReportRows({ now }), { archived: 0, failed: 0 });

    const excel = response();
    await downloadRecipientReport({ params: { id: campaignId }, user: { _id: fixture.ownerId, role: "User" } }, excel);
    assert.equal(excel.code, 200);
    const worksheet = xlsx.read(excel.body, { type: "buffer" }).Sheets["Campaign Report"];
    assert.deepEqual(xlsx.utils.sheet_to_json(worksheet, { header: 1 }).slice(1).map(row => row[1]), fixture.rows.map(row => row.phoneNumber));
    assert.deepEqual(await loadSpreadsheetRows(campaignId, "draft"), fixture.rows);

    const filtering = response();
    await getFilteringRequest({ params: { id: requestId }, user: { _id: userId, role: "User" } }, filtering);
    assert.equal(filtering.code, 200);
    const numbers = filteringRows.map(row => row.phoneNumber).join("\n");
    assert.equal(filtering.body.data.submittedNumbers, numbers);
    assert.equal(filtering.body.data.publishedNumbers, numbers);

    await saveSpreadsheetRows(campaignId, "draft", fixture.rows, null);
    assert.equal(await CampaignChunk.countDocuments({ campaignId, kind: "draft", archive: { $exists: true } }), 0);
    assert.deepEqual(await loadSpreadsheetRows(campaignId, "draft"), fixture.rows);
});

test("a failed or stale archive leaves the current MongoDB rows in place", async (t) => {
    mockArchiveStorage(t, { corrupt: true });
    const campaignId = oid();
    const fixture = await campaignFixture(campaignId);
    assert.deepEqual(await archiveOldReportRows({ now, onError() {} }), { archived: 0, failed: 2 });
    assert.equal(await CampaignChunk.countDocuments({ campaignId, rows: { $exists: true } }), 3);
    t.mock.restoreAll();
    mockArchiveStorage(t);

    const editedRows = fixture.rows.slice(1);
    const result = await archiveOldReportRows({ now, storeArchive: async (input) => {
        const archive = await storeReportRowsArchive(input);
        if (input.kind === "draft") await saveSpreadsheetRows(campaignId, "draft", editedRows, null);
        return archive;
    } });
    assert.deepEqual(result, { archived: 1, failed: 0 });
    assert.deepEqual(await loadSpreadsheetRows(campaignId, "draft"), editedRows);
});

test("cleanup removes batches of orphan chunks and deleting a campaign removes its chunks", async () => {
    const campaignId = oid();
    await campaignFixture(campaignId);
    await CampaignChunk.collection.insertMany(Array.from({ length: 103 }, (_, chunkIndex) => ({
        campaignId: oid(), kind: "draft", chunkIndex, rows: [],
    })));
    assert.deepEqual(await cleanOrphanCampaignReportChunks(), { found: 103, removed: 0 });
    assert.deepEqual(await cleanOrphanCampaignReportChunks({ apply: true }), { found: 103, removed: 103 });
    assert.equal(await CampaignChunk.countDocuments(), 3);

    const res = response();
    await deleteCampaign({ params: { id: campaignId }, user: { _id: oid(), role: "Super Admin" } }, res);
    assert.equal(res.code, 200);
    assert.equal(await Campaign.exists({ _id: campaignId }), null);
    assert.equal(await CampaignChunk.countDocuments({ campaignId }), 0);
});
