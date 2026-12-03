import Campaign from "../models/campaign.model.js";
import CampaignSpreadsheetChunk from "../models/campaignSpreadsheet.model.js";
import NumberFilterRequest, { NumberFilterRowChunk } from "../models/number-filter-request.model.js";
import { creditTransactionOptions } from "../helpers/credit-amount.js";
import { storeReportRowsArchive } from "./report-archive-storage.js";

const retentionMs = 90 * 24 * 60 * 60 * 1000;
const archiveBatchSize = 10;
const cleanupBatchSize = 100;
const reportTypes = [
    {
        name: "campaign", owner: Campaign, chunks: CampaignSpreadsheetChunk, ownerField: "campaignId",
        statuses: ["completed", "failed"], publishedField: "publishedSpreadsheet.publishedAt",
    },
    {
        name: "filtering", owner: NumberFilterRequest, chunks: NumberFilterRowChunk, ownerField: "requestId",
        statuses: ["PUBLISHED", "CLOSED"], publishedField: "publishedAt",
    },
];

function matchesPublishedReport(type, cutoff) {
    return {
        status: { $in: type.statuses },
        [type.publishedField]: { $type: "date", $lte: cutoff },
        updatedAt: { $lte: cutoff },
    };
}

function joinReportOwner(type, pipeline) {
    return {
        $lookup: {
            from: type.owner.collection.name, localField: type.ownerField, foreignField: "_id",
            pipeline: [...pipeline, { $project: { _id: 1 } }], as: "owner",
        },
    };
}

async function archiveRowSet(type, firstChunk, eligibility, now, storeArchive) {
    const ownerId = firstChunk[type.ownerField];
    const filter = { [type.ownerField]: ownerId, kind: firstChunk.kind };
    const chunks = await type.chunks.find(filter).sort({ chunkIndex: 1 }).lean();
    if (!chunks.length || chunks[0].archive || !chunks[0]._id.equals(firstChunk._id)) return false;
    const archive = await storeArchive({
        type: type.name, ownerId, kind: firstChunk.kind, rows: chunks.flatMap(chunk => chunk.rows), now,
    });

    const session = await type.owner.startSession();
    try {
        return await session.withTransaction(async () => {
            const owner = await type.owner.exists({ _id: ownerId, ...eligibility }).session(session);
            if (!owner) return false;
            // Every report rewrite replaces its chunk IDs. Hold the transaction
            // snapshot through the swap so a republish or delete cannot race it.
            const current = await type.chunks.find(filter).sort({ chunkIndex: 1 }).select("_id archive").session(session).lean();
            if (current.length !== chunks.length || current[0]?.archive ||
                current.some((chunk, index) => !chunk._id.equals(chunks[index]._id))) return false;
            await type.chunks.updateOne({ _id: firstChunk._id }, { $set: { archive }, $unset: { rows: 1 } }, { session });
            await type.chunks.deleteMany({ ...filter, _id: { $ne: firstChunk._id } }, { session });
            return true;
        }, creditTransactionOptions);
    } finally {
        await session.endSession();
    }
}

export async function archiveOldReportRows({ now = new Date(), storeArchive = storeReportRowsArchive, onError = console.error } = {}) {
    const cutoff = new Date(now.getTime() - retentionMs);
    const result = { archived: 0, failed: 0 };
    for (const type of reportTypes) {
        const eligibility = matchesPublishedReport(type, cutoff);
        const candidates = type.chunks.aggregate([
            { $match: { chunkIndex: 0, archive: { $exists: false } } },
            { $project: { [type.ownerField]: 1, kind: 1 } },
            joinReportOwner(type, [{ $match: eligibility }]),
            { $match: { "owner.0": { $exists: true } } },
        ]).cursor({ batchSize: archiveBatchSize });
        let attempted = 0;
        for await (const firstChunk of candidates) {
            try {
                if (await archiveRowSet(type, firstChunk, eligibility, now, storeArchive)) result.archived++;
            } catch {
                result.failed++;
                onError("Private report archive failed for " + type.name + " " + firstChunk[type.ownerField] + " (" + firstChunk.kind + ").");
            }
            if (++attempted >= archiveBatchSize) break;
        }
    }
    return result;
}

export async function cleanOrphanCampaignReportChunks({ apply = false } = {}) {
    const [type] = reportTypes;
    let checkedThrough;
    let found = 0;
    let removed = 0;
    for (;;) {
        const batch = await type.chunks.aggregate([
            { $match: checkedThrough ? { _id: { $gt: checkedThrough } } : {} },
            { $project: { campaignId: 1 } },
            { $sort: { _id: 1 } },
            joinReportOwner(type, []),
            { $match: { "owner.0": { $exists: false } } },
            { $limit: cleanupBatchSize },
        ]);
        if (!batch.length) return { found, removed };
        checkedThrough = batch.at(-1)._id;
        found += batch.length;
        if (!apply) continue;

        const session = await Campaign.startSession();
        try {
            removed += await session.withTransaction(async () => {
                const parentIds = await Campaign.distinct("_id", { _id: { $in: batch.map(chunk => chunk.campaignId) } }).session(session);
                const parents = new Set(parentIds.map(String));
                const orphanIds = batch.filter(chunk => !parents.has(String(chunk.campaignId))).map(chunk => chunk._id);
                const deleted = await CampaignSpreadsheetChunk.deleteMany({ _id: { $in: orphanIds } }, { session });
                return deleted.deletedCount;
            }, creditTransactionOptions);
        } finally {
            await session.endSession();
        }
    }
}
