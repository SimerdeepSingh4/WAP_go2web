import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import mongoose from "mongoose";
import express from "express";
import cookieParser from "cookie-parser";
import { MongoMemoryReplSet } from "mongodb-memory-server";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/optional-security-config-test",
    JWT_SECRET: "optional-security-config-test-secret",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: "test",
    CLIENT_URL: "http://localhost:5173",
    DOTENV_CONFIG_QUIET: "true",
});

const { default: config } = await import("../config/config.js");

delete process.env.AUDIT_SIGNING_KEY;
delete process.env.VAPID_PUBLIC_KEY;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.VAPID_SUBJECT;

const { default: connectToDB } = await import("../config/db.js");
const { isAuditConfigured, auditRequestContext } = await import("./audit.service.js");
const { pushConfigured, sendPush, startNotificationWorker, closeNotificationWorker } = await import("../workers/notification.worker.js");
const { default: User } = await import("../models/user.model.js");
const { default: Wallet } = await import("../models/wallet.model.js");
const { AuditEvent } = await import("../models/audit.model.js");
const { NotificationEvent } = await import("../models/notification.model.js");
const { recordCreditCaseEvent } = await import("./credit-reconciliation.service.js");
const { inspectCreditAccount } = await import("./credit-evidence.service.js");
const { creditTransactionOptions } = await import("../helpers/credit-amount.js");
const { protectBrowserRequest } = await import("../middlewares/browser-request.middleware.js");
const { protect } = await import("../middlewares/auth.middleware.js");
const { default: authRouter } = await import("../routes/auth.routes.js");
const { default: enterpriseRouter } = await import("../routes/enterprise.routes.js");
const { default: notificationRouter } = await import("../routes/notification.routes.js");
const { initSocket } = await import("./socket.service.js");

let mongo;
let server;
let sockets;
let origin;
const password = "test-password-123";

before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    config.MONGO_URI = mongo.getUri();
    await connectToDB();

    const admin = await User.create({
        username: "SuperAdminOptional",
        email: "super-optional@example.test",
        password,
        role: "Super Admin",
        status: "active",
    });
    const client = await User.create({
        username: "ClientOptional",
        email: "client-optional@example.test",
        password,
        role: "User",
        createdBy: admin._id,
        status: "active",
    });
    const walletSession = await mongoose.startSession();
    try {
        await walletSession.withTransaction(async () => {
            await Wallet.create([{ userId: client._id, balance: 0, balanceMinor: 0 }], { session: walletSession });
        }, creditTransactionOptions);
    } finally {
        await walletSession.endSession();
    }

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(auditRequestContext);
    app.use(protectBrowserRequest);
    app.use("/api/auth", authRouter);
    app.use("/api/enterprise", enterpriseRouter);
    app.use("/api/notifications", notificationRouter);
    app.post("/api/test-update", protect, async (req, res) => {
        await User.updateOne({ _id: req.user._id }, { $set: { phone: "9999999999" } });
        res.json({ success: true });
    });

    server = createServer(app);
    sockets = initSocket(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    delete process.env.AUDIT_SIGNING_KEY;
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
    await closeNotificationWorker();
    if (sockets) await new Promise((resolve) => sockets.close(resolve));
    if (server?.listening) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.disconnect();
    await mongo?.stop();
});

async function api(path, { method = "GET", body, cookie, userId, sessionId } = {}) {
    const headers = { "Content-Type": "application/json", "X-App-Request": "1" };
    if (cookie) headers.Cookie = cookie;
    if (userId) headers["X-Expected-Account"] = String(userId);
    if (sessionId) headers["X-Expected-Session"] = String(sessionId);
    const res = await fetch(origin + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get("set-cookie");
    return {
        status: res.status,
        body: await res.json(),
        cookie: setCookie ? setCookie.split(";")[0] : cookie,
    };
}

test("server, auth, writes, notifications, and reconciliation work without AUDIT_SIGNING_KEY or VAPID keys", async () => {
    assert.equal(isAuditConfigured(), false);
    assert.equal(pushConfigured(), false);
    assert.equal(await sendPush({}), "skipped");

    await startNotificationWorker();
    await closeNotificationWorker();

    const loginRes = await api("/api/auth/login", {
        method: "POST",
        body: { username: "SuperAdminOptional", password },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.auditLogEnabled, false);
    const session = {
        cookie: loginRes.cookie,
        userId: loginRes.body.user.id,
        sessionId: loginRes.body.currentSession.id,
    };

    const meRes = await api("/api/auth/me", session);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.auditLogEnabled, false);

    const updateRes = await api("/api/test-update", { method: "POST", body: {}, ...session });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.success, true);

    const auditList = await api("/api/enterprise/audit", session);
    assert.equal(auditList.status, 404);
    assert.equal(auditList.body.code, "AUDIT_DISABLED");

    const auditVerify = await api("/api/enterprise/audit/verify?stream=test", session);
    assert.equal(auditVerify.status, 404);
    assert.equal(auditVerify.body.code, "AUDIT_DISABLED");

    const prefs = await api("/api/notifications/preferences", session);
    assert.equal(prefs.status, 200);
    assert.equal(prefs.body.pushAvailable, false);
    assert.equal(prefs.body.publicKey, null);

    const subscribe = await api("/api/notifications/push", { method: "POST", body: {}, ...session });
    assert.equal(subscribe.status, 503);

    const client = await User.findOne({ username: "ClientOptional" }).lean();
    assert.ok(await NotificationEvent.countDocuments({ kind: "user", "data.id": client._id }) >= 1);
    assert.equal(await AuditEvent.countDocuments({}), 0);

    const dbSession = await mongoose.startSession();
    try {
        await dbSession.withTransaction(async () => {
            await recordCreditCaseEvent(client._id, "detected", { reason: "test" }, { role: "System" }, dbSession);
            const inspection = await inspectCreditAccount(client._id, dbSession);
            assert.equal(inspection.summary.audit.count, 0);
        }, creditTransactionOptions);
    } finally {
        await dbSession.endSession();
    }
});

test("invalid VAPID keys do not crash worker startup and disable push cleanly", async () => {
    process.env.VAPID_PUBLIC_KEY = "not-a-valid-key";
    process.env.VAPID_PRIVATE_KEY = "not-a-valid-key";
    process.env.VAPID_SUBJECT = "invalid-subject";

    await startNotificationWorker();
    assert.equal(pushConfigured(), false);
    await closeNotificationWorker();

    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
});

test("audit endpoints and user.auditLogEnabled activate when AUDIT_SIGNING_KEY is configured", async () => {
    process.env.AUDIT_SIGNING_KEY = "configured-audit-signing-key-at-least-32-bytes";
    try {
        assert.equal(isAuditConfigured(), true);
        const loginRes = await api("/api/auth/login", {
            method: "POST",
            body: { username: "SuperAdminOptional", password },
        });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.body.user.auditLogEnabled, true);
        const session = {
            cookie: loginRes.cookie,
            userId: loginRes.body.user.id,
            sessionId: loginRes.body.currentSession.id,
        };

        const updateRes = await api("/api/test-update", { method: "POST", body: {}, ...session });
        assert.equal(updateRes.status, 200);

        const auditList = await api("/api/enterprise/audit?scope=all", session);
        assert.equal(auditList.status, 200);
        assert.equal(auditList.body.success, true);
        assert.ok(auditList.body.items.length >= 1);
    } finally {
        delete process.env.AUDIT_SIGNING_KEY;
    }
});
