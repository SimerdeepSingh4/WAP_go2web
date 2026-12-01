import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { registerHooks } from "node:module";
import { MongoMemoryReplSet } from "mongodb-memory-server";

const queueStub = "export const campaignQueue={on(){},close:async()=>{}};export const scheduleCampaignJob=async()=>null;export const cancelCampaignJob=async()=>false;export const getCampaignJobStatus=async()=>null;";
const hooks = registerHooks({
    resolve(specifier, context, next) {
        return specifier.endsWith("/queues/campaign.queue.js")
            ? { url: `data:text/javascript,${encodeURIComponent(queueStub)}`, shortCircuit: true }
            : next(specifier, context);
    },
});

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/campaign-daily-usage-test",
    JWT_SECRET: "campaign-daily-usage-test-secret",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: "test",
    DOTENV_CONFIG_QUIET: "true",
});

const { default: userModel } = await import("../models/user.model.js");
const { default: campaignModel } = await import("../models/campaign.model.js");
const { NotificationEvent } = await import("../models/notification.model.js");
const { default: redisClient } = await import("../config/redis.js");
const { getCampaignDailyUsage } = await import("./campaign.controller.js");

let mongo;

before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    await Promise.all([userModel.init(), campaignModel.init(), NotificationEvent.init()]);
});

after(async () => {
    hooks.deregister();
    redisClient.disconnect();
    await mongoose.disconnect();
    await mongo?.stop();
});

function mockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
}

test("getCampaignDailyUsage suggests creator username with zero-padded sequential campaign number", async () => {
    const user = await userModel.create({
        username: "ABCD",
        email: "abcd@example.test",
        password: "password123",
        role: "Reseller",
    });

    const firstRes = mockRes();
    await getCampaignDailyUsage({ user }, firstRes);
    assert.equal(firstRes.statusCode, 200);
    assert.equal(firstRes.body.nextCampaignNumber, 1);
    assert.equal(firstRes.body.defaultCampaignTitle, "ABCD01");

    await campaignModel.insertMany([
        { userId: user._id, campaignTitle: "Launch One", messageBody: "hi", totalRecipients: 1 },
        { userId: user._id, campaignTitle: "Launch Two", messageBody: "hi", totalRecipients: 1 },
        { userId: user._id, campaignTitle: "Launch Three", messageBody: "hi", totalRecipients: 1 },
    ]);

    const fourthRes = mockRes();
    await getCampaignDailyUsage({ user }, fourthRes);
    assert.equal(fourthRes.statusCode, 200);
    assert.equal(fourthRes.body.totalCampaigns, 3);
    assert.equal(fourthRes.body.nextCampaignNumber, 4);
    assert.equal(fourthRes.body.defaultCampaignTitle, "ABCD04");

    await campaignModel.create({
        userId: user._id,
        campaignTitle: "ABCD04",
        messageBody: "hi",
        totalRecipients: 1,
    });
    await campaignModel.deleteOne({ userId: user._id, campaignTitle: "Launch One" });

    const afterDeleteRes = mockRes();
    await getCampaignDailyUsage({ user }, afterDeleteRes);
    assert.equal(afterDeleteRes.statusCode, 200);
    assert.equal(afterDeleteRes.body.totalCampaigns, 3);
    assert.equal(afterDeleteRes.body.nextCampaignNumber, 5);
    assert.equal(afterDeleteRes.body.defaultCampaignTitle, "ABCD05");
});
