import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/notification-pruning-test",
    JWT_SECRET: "notification-pruning-test-secret",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: "test",
    DOTENV_CONFIG_QUIET: "true",
});

delete process.env.AUDIT_SIGNING_KEY;

const { Notification, NotificationEvent, PushDelivery } = await import("../models/notification.model.js");
const { default: User } = await import("../models/user.model.js");
const {
    deliverEvent,
    pruneRecipientNotifications,
    purgeOldNotifications,
    upsertRecipientNotification,
} = await import("./notification.service.js");

let mongo;

before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    await Promise.all([
        User.init(),
        Notification.init(),
        NotificationEvent.init(),
        PushDelivery.init(),
    ]);
});

after(async () => {
    delete process.env.NOTIFICATION_MAX_PER_USER;
    delete process.env.NOTIFICATION_RETENTION_DAYS;
    await mongoose.disconnect();
    await mongo?.stop();
});

function makeNotificationDocs(recipientId, count, baseTimeMs) {
    return Array.from({ length: count }, (_, idx) => {
        const createdAt = new Date(baseTimeMs + idx * 1000);
        return {
            _id: new mongoose.Types.ObjectId(),
            recipientId,
            recipientRole: "User",
            eventId: `evt:${recipientId}:${idx}`,
            groupKey: `grp:${recipientId}:${idx}`,
            category: "system",
            title: `Notice ${idx + 1}`,
            body: `Body ${idx + 1}`,
            href: "/user/notifications",
            createdAt,
            expiresAt: new Date(createdAt.getTime() + 30 * 86400000),
        };
    });
}

test("pruneRecipientNotifications deletes oldest notifications first above cap and cleans push deliveries", async () => {
    const recipientId = new mongoose.Types.ObjectId();
    const docs = makeNotificationDocs(recipientId, 6, Date.now() - 10_000);
    await Notification.collection.insertMany(docs);
    await PushDelivery.collection.insertMany(
        docs.map((doc) => ({
            notificationId: doc._id,
            subscriptionId: new mongoose.Types.ObjectId(),
            userId: recipientId,
            state: "pending",
        }))
    );

    const deleted = await pruneRecipientNotifications(recipientId, 4);
    assert.equal(deleted, 2);

    const remaining = await Notification.find({ recipientId }).sort({ createdAt: 1, _id: 1 }).lean();
    assert.equal(remaining.length, 4);
    assert.deepEqual(
        remaining.map((row) => row.title),
        ["Notice 3", "Notice 4", "Notice 5", "Notice 6"]
    );
    assert.equal(await PushDelivery.countDocuments({ userId: recipientId }), 4);
});

test("purgeOldNotifications removes expired or >30-day notifications and trims overflowing recipients oldest-first", async () => {
    await Notification.deleteMany({});
    await PushDelivery.deleteMany({});
    const userA = new mongoose.Types.ObjectId();
    const userB = new mongoose.Types.ObjectId();
    const now = new Date();
    const fortyDaysAgo = new Date(now.getTime() - 40 * 86400000);

    const oldDoc = {
        _id: new mongoose.Types.ObjectId(),
        recipientId: userA,
        recipientRole: "User",
        eventId: "evt:old:1",
        groupKey: "grp:old:1",
        category: "system",
        title: "Legacy 40-day notification",
        href: "/user/notifications",
        createdAt: fortyDaysAgo,
        // Simulate older 90-day TTL row still in Mongo
        expiresAt: new Date(fortyDaysAgo.getTime() + 90 * 86400000),
    };
    const expiredTtlDoc = {
        _id: new mongoose.Types.ObjectId(),
        recipientId: userA,
        recipientRole: "User",
        eventId: "evt:old:2",
        groupKey: "grp:old:2",
        category: "system",
        title: "Expired TTL notification",
        href: "/user/notifications",
        createdAt: new Date(now.getTime() - 3600_000),
        expiresAt: new Date(now.getTime() - 1000),
    };
    const recentDoc = {
        _id: new mongoose.Types.ObjectId(),
        recipientId: userA,
        recipientRole: "User",
        eventId: "evt:fresh:1",
        groupKey: "grp:fresh:1",
        category: "system",
        title: "Fresh notification",
        href: "/user/notifications",
        createdAt: new Date(now.getTime() - 1000),
        expiresAt: new Date(now.getTime() + 30 * 86400000),
    };
    const overflowDocs = makeNotificationDocs(userB, 5, now.getTime() - 20_000);

    await Notification.collection.insertMany([oldDoc, expiredTtlDoc, recentDoc, ...overflowDocs]);

    const result = await purgeOldNotifications({ now, retentionDays: 30, maxPerRecipient: 3 });
    assert.equal(result.deletedExpired, 2);
    assert.equal(result.deletedOverflow, 2);

    const userARemaining = await Notification.find({ recipientId: userA }).lean();
    assert.deepEqual(userARemaining.map((n) => n.title), ["Fresh notification"]);

    const userBRemaining = await Notification.find({ recipientId: userB }).sort({ createdAt: 1 }).lean();
    assert.deepEqual(userBRemaining.map((n) => n.title), ["Notice 3", "Notice 4", "Notice 5"]);
});

test("upsertRecipientNotification and deliverEvent enforce NOTIFICATION_MAX_PER_USER automatically", async () => {
    process.env.NOTIFICATION_MAX_PER_USER = "2";
    try {
        const user = await User.create({
            username: "NotifCapUser",
            email: "notif-cap@example.test",
            password: "Password123",
            role: "User",
            status: "active",
        });

        await upsertRecipientNotification({
            recipientId: user._id,
            groupKey: "direct:1",
            payload: { recipientRole: "User", eventId: "e1", category: "accounts", title: "Direct 1", href: "/user" },
        });
        await upsertRecipientNotification({
            recipientId: user._id,
            groupKey: "direct:2",
            payload: { recipientRole: "User", eventId: "e2", category: "accounts", title: "Direct 2", href: "/user" },
        });
        await deliverEvent({
            kind: "expiry",
            eventKey: "expiry:cap:3",
            data: { userId: user._id, kind: "account", expired: false, version: Date.now() },
        });

        const remaining = await Notification.find({ recipientId: user._id }).sort({ createdAt: 1 }).lean();
        assert.equal(remaining.length, 2);
        assert.equal(remaining.some((row) => row.groupKey === "direct:1"), false);
        assert.equal(remaining.some((row) => row.groupKey === "direct:2"), true);
    } finally {
        delete process.env.NOTIFICATION_MAX_PER_USER;
    }
});
