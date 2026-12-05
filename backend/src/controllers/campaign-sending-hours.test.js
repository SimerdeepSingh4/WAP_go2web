import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/campaign-sending-hours-test",
    JWT_SECRET: "campaign-sending-hours-test-secret",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: "test",
    AUDIT_SIGNING_KEY: "campaign-sending-hours-only-signing-key",
    DOTENV_CONFIG_QUIET: "true",
});

const { default: campaignRouter } = await import("../routes/campaign.routes.js");
const { default: settingsRouter } = await import("../routes/settings.routes.js");
const { default: User } = await import("../models/user.model.js");
const { default: Session } = await import("../models/session.model.js");
const { default: Campaign } = await import("../models/campaign.model.js");
const { default: Wallet } = await import("../models/wallet.model.js");
const { postCreditMovement } = await import("../services/credit-posting.service.js");
const { runCreditTransaction } = await import("../helpers/credit-operation.js");

let mongo, server, origin, userId, adminId;
const auth = {};

before(async () => {
    const binary = fileURLToPath(new URL("../../node_modules/.cache/mongodb-memory-server/mongod-x64-win32-8.2.6.exe", import.meta.url));
    mongo = await MongoMemoryReplSet.create({ ...(existsSync(binary) ? { binary: { systemBinary: binary } } : {}), replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });

    for (const role of ["Super Admin", "User"]) {
        const _id = new mongoose.Types.ObjectId();
        await User.collection.insertOne({ _id, role, username: role, email: `${role.replaceAll(" ", "")}@example.test`, status: "active" });
        const token = jwt.sign({ userId: String(_id) }, process.env.JWT_SECRET);
        const session = await Session.create({ userId: _id, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date("2099-01-01") });
        auth[role] = { Cookie: `token=${token}`, "X-Expected-Account": String(_id), "X-Expected-Session": String(session._id) };
        if (role === "User") userId = _id;
        else adminId = _id;
    }
    await Wallet.create({ userId, balance: 0 });
    await runCreditTransaction(session => postCreditMovement({
        session,
        operationKey: "campaign-sending-hours:test-allocation",
        type: "ALLOCATE",
        category: "CAMPAIGN",
        amount: 30,
        toUser: userId,
        performedBy: adminId,
    }), { walletIds: [userId] });

    const app = express();
    app.use(express.json());
    app.use("/api/campaigns", campaignRouter);
    app.use("/api/settings", settingsRouter);
    await new Promise(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
    origin = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
    await mongo?.stop();
});

async function request(method, path, payload, status, role = "Super Admin", key = randomUUID()) {
    const response = await fetch(origin + path, {
        method,
        headers: { ...auth[role], "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(payload),
    });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
}

const payload = {
    campaignTitle: "Sending hours test",
    messageBody: "Test message",
    recipients: ["919876543210", "919876543210"],
    schedule: "now",
};

test("queue mode holds submissions at closing time, applies to edits, and gates campaign launch", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-04T13:30:00.000Z") });
    await request("PATCH", "/settings/platform", { startTime: "09:00", endTime: "19:00", outOfWindowBehavior: "queue" }, 200);
    const key = randomUUID();
    const submitted = await request("POST", "/campaigns", payload, 201, "User", key);
    const id = submitted.data._id;
    assert.equal(submitted.message, "Campaign submitted.");
    assert.equal(submitted.duplicateStats.duplicatesFound, 1);
    assert.equal(submitted.data.status, "pending");
    assert.equal(submitted.data.scheduledTime, "2026-12-05T03:30:00.000Z");
    assert.equal((await request("POST", "/campaigns", payload, 201, "User", key)).data._id, id);
    assert.equal((await Wallet.findOne({ userId }).lean()).creditBalances.CAMPAIGN.available, 28);

    const blocked = await request("PATCH", `/campaigns/${id}/status`, { status: "ongoing" }, 409);
    assert.equal(blocked.code, "CAMPAIGN_OUTSIDE_SENDING_HOURS");
    const edited = await request("PATCH", `/campaigns/${id}/schedule`, { scheduledTime: "2026-12-05T01:00:00.000Z" }, 200, "User");
    assert.equal(edited.data.scheduledTime, "2026-12-05T03:30:00.000Z");
    await request("PATCH", `/campaigns/${id}/status`, { status: "scheduled" }, 200);
    await request("POST", `/campaigns/${id}/launch-now`, {}, 409, "User");

    t.mock.timers.setTime(new Date("2026-12-05T03:30:00.000Z").getTime());
    await request("POST", `/campaigns/${id}/launch-now`, {}, 200, "User");
    assert.equal((await Campaign.findById(id)).status, "ongoing");
});

test("reject mode prevents charges for out-of-hours send times and allows an in-window schedule", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-04T13:30:00.000Z") });
    await request("PATCH", "/settings/platform", { outOfWindowBehavior: "reject" }, 200);
    const balance = (await Wallet.findOne({ userId }).lean()).creditBalances.CAMPAIGN.available;
    const count = await Campaign.countDocuments();
    const closed = await request("POST", "/campaigns", payload, 409, "User");
    assert.equal(closed.code, "CAMPAIGN_OUTSIDE_SENDING_HOURS");
    assert.deepEqual(closed.sendingHours, { startTime: "09:00", endTime: "19:00" });
    await request("POST", "/campaigns", { ...payload, schedule: "later", scheduledTime: "2026-12-05T13:30:00.000Z" }, 409, "User");
    assert.equal(await Campaign.countDocuments(), count);
    assert.equal((await Wallet.findOne({ userId }).lean()).creditBalances.CAMPAIGN.available, balance);

    const inWindow = "2026-12-05T03:30:00.000Z";
    const submitted = await request("POST", "/campaigns", { ...payload, schedule: "later", scheduledTime: inWindow }, 201, "User");
    assert.equal(submitted.data.scheduledTime, inWindow);
    await request("PATCH", "/settings/platform", { startTime: "19:00" }, 400);
    await request("PATCH", "/settings/platform", { outOfWindowBehavior: "ignore" }, 400);
});
