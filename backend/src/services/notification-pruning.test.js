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

const { Notification, NotificationEvent, PushDelivery, PushSubscription } = await import("../models/notification.model.js");
const { default: User } = await import("../models/user.model.js");
const {
    deliverEvent,
    notificationScope,
    canDeliverNotification,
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
    await mongoose.disconnect();
    await mongo?.stop();
});

const DAY_MS = 86_400_000;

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

test("delivery retry warnings stay out of the inbox, archive, counts and push", async () => {
    const admin = { _id: new mongoose.Types.ObjectId(), role: "Super Admin" };
    const docs = makeNotificationDocs(admin._id, 3, Date.now()).map(doc => ({
        ...doc, recipientRole: admin.role, managed: false,
    }));
    docs[0].groupKey = "operations:system:delivery-failure";
    docs[1].title = "Notification delivery needs attention";
    docs[1].archivedAt = new Date();
    await Notification.collection.insertMany(docs);
    const scope = await notificationScope(admin);
    assert.equal(await Notification.countDocuments(scope), 1);
    assert.equal(await Notification.countDocuments({ ...scope, archivedAt: { $ne: null } }), 0);
    assert.equal(await canDeliverNotification(docs[0], admin), false);
    assert.equal(await canDeliverNotification(docs[1], admin), false);
    assert.equal(await canDeliverNotification(docs[2], admin), true);
});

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

test("purgeOldNotifications applies role and priority retention to existing inbox records", async () => {
    await Notification.deleteMany({});
    await PushDelivery.deleteMany({});
    const userA = new mongoose.Types.ObjectId();
    const userB = new mongoose.Types.ObjectId();
    const now = new Date();
    const legacyCases = [
        { role: "User", age: 3, keep: false },
        { role: "User", age: 2, keep: true },
        { role: "Reseller", age: 5, keep: false },
        { role: "Reseller", age: 4, keep: true },
        { role: "Super Admin", age: 7, keep: false },
        { role: "Super Admin", age: 6, keep: true },
        { role: "User", age: 6, priority: "urgent", keep: true },
        { role: "User", age: 7, priority: "urgent", keep: false },
        { role: "Reseller", age: 6, itemType: "transaction", fieldKey: "REQUEST", keep: true },
        { role: "Reseller", age: 7, itemType: "transaction", fieldKey: "REQUEST", keep: false },
    ];
    const legacyRecords = legacyCases.map(({ role, age, keep, ...fields }) => ({
        keep,
        document: {
            ...makeNotificationDocs(new mongoose.Types.ObjectId(), 1, now.getTime() - age * DAY_MS)[0],
            ...fields,
            recipientRole: role,
        },
    }));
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

    const legacyDocs = legacyRecords.map(record => record.document);
    await Notification.collection.insertMany([...legacyDocs, expiredTtlDoc, recentDoc, ...overflowDocs]);

    const result = await purgeOldNotifications({ now, maxPerRecipient: 3 });
    assert.equal(result.deletedExpired, 6);
    assert.equal(result.deletedOverflow, 2);

    const keptLegacyIds = await Notification.distinct("_id", { _id: { $in: legacyDocs.map(doc => doc._id) } });
    const expectedIds = legacyRecords.filter(record => record.keep).map(record => String(record.document._id));
    assert.deepEqual(keptLegacyIds.map(String).sort(), expectedIds.sort());

    const userARemaining = await Notification.find({ recipientId: userA }).lean();
    assert.deepEqual(userARemaining.map((n) => n.title), ["Fresh notification"]);

    const userBRemaining = await Notification.find({ recipientId: userB }).sort({ createdAt: 1 }).lean();
    assert.deepEqual(userBRemaining.map((n) => n.title), ["Notice 3", "Notice 4", "Notice 5"]);
});

test("important notifications use seven-day expiry and survive the inbox cap", async () => {
    const recipientId = new mongoose.Types.ObjectId();
    const cases = [
        { recipientRole: "User", priority: "urgent", days: 7 },
        { recipientRole: "Reseller", itemType: "transaction", fieldKey: "REQUEST", days: 7 },
        { recipientRole: "User", days: 3 },
        { recipientRole: "Reseller", days: 5 },
        { recipientRole: "Super Admin", days: 7 },
    ];
    const notifications = [];
    for (const [index, { days, ...fields }] of cases.entries()) {
        const groupKey = `retention:${index}`;
        const notification = await upsertRecipientNotification({ recipientId, groupKey, payload: {
            ...fields, eventId: groupKey, category: "system", title: groupKey, href: "/user/notifications",
        } });
        assert.equal(notification.expiresAt - notification.createdAt, days * DAY_MS);
        notifications.push(notification);
    }

    await pruneRecipientNotifications(recipientId, 1);
    const remaining = await Notification.distinct("_id", { recipientId });
    assert.deepEqual(remaining.map(String).sort(), notifications.slice(0, 2).map(item => String(item._id)).sort());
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
        const expiryNotice = remaining.find(row => row.lastEventId === "expiry:cap:3");
        assert.equal(expiryNotice.expiresAt - expiryNotice.createdAt, 3 * DAY_MS);

        const oldDate = new Date(Date.now() - 4 * DAY_MS);
        await Notification.collection.updateOne({ _id: expiryNotice._id }, { $set: { createdAt: oldDate } });
        await deliverEvent({
            kind: "expiry",
            eventKey: "expiry:cap:4",
            data: { userId: user._id, kind: "account", expired: false, version: expiryNotice.version + 1 },
        });
        const refreshed = await Notification.findById(expiryNotice._id).lean();
        assert.equal(refreshed.lastEventId, "expiry:cap:4");
        assert.ok(refreshed.createdAt > oldDate);
        assert.equal(refreshed.expiresAt - refreshed.createdAt, 3 * DAY_MS);
        await purgeOldNotifications();
        assert.ok(await Notification.exists({ _id: refreshed._id }));
    } finally {
        delete process.env.NOTIFICATION_MAX_PER_USER;
    }
});

test("only Super Admin browser subscriptions receive jobs for dashboard notifications", async () => {
    const accounts = ["Super Admin", "Reseller", "User"].map((role, i) => ({
        _id: new mongoose.Types.ObjectId(), role, username: `Push account ${i}`, email: `push-${i}@example.test`, status: "active",
    }));
    const [admin, reseller, user] = accounts;
    Object.assign(user, { createdBy: reseller._id, resellerId: reseller._id });
    await User.collection.insertMany(accounts);
    await PushSubscription.collection.insertMany(accounts.map(account => ({
        userId: account._id, endpointHash: String(account._id),
    })));
    await deliverEvent({ kind: "expiry", eventKey: "admin-only-push", data: { userId: user._id, kind: "account", version: Date.now() } });
    for (const account of accounts) {
        assert.ok(await Notification.exists({ recipientId: account._id, lastEventId: "admin-only-push" }));
        assert.equal(await PushDelivery.countDocuments({ userId: account._id }), account === admin ? 1 : 0);
    }
});
