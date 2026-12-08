import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { io as connect } from "socket.io-client";

Object.assign(process.env, { MONGO_URI: "mongodb://127.0.0.1/browser-session-test", JWT_SECRET: "browser-session-test-secret", REDIS_HOST: "127.0.0.1", REDIS_PORT: "6379", REDIS_PASSWORD: "test", AUDIT_SIGNING_KEY: "browser-session-test-audit-key-at-least-32-bytes", CLIENT_URL: "http://localhost:5173", DOTENV_CONFIG_QUIET: "true" });
const { default: User } = await import("../models/user.model.js");
const { default: Campaign } = await import("../models/campaign.model.js");
const { default: Session } = await import("../models/session.model.js");
const { AuditEvent, AuditHead } = await import("../models/audit.model.js");
const { NotificationEvent } = await import("../models/notification.model.js");
const { default: authRouter } = await import("../routes/auth.routes.js");
const { default: campaignRouter } = await import("../routes/campaign.routes.js");
const { protect } = await import("../middlewares/auth.middleware.js");
const { protectBrowserRequest } = await import("../middlewares/browser-request.middleware.js");
const { startFullAccessImpersonation, exitFullAccessImpersonation, impersonateUser, exitPreviewMode } = await import("../controllers/user.controller.js");
const { initSocket } = await import("../services/socket.service.js");
const { tokenHash } = await import("./browser-session.js");

let mongo, server, sockets, origin, writes = 0;
const accounts = {};
const password = "test-session-password";
before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    await Promise.all([User.init(), Session.init(), AuditEvent.init(), AuditHead.init(), NotificationEvent.init()]);
    const hash = await bcrypt.hash(password, 4);
    for (const role of ["Super Admin", "Reseller", "User"]) {
        const account = {
            _id: new mongoose.Types.ObjectId(),
            username: role,
            email: `${role.replace(/ /g, "")}@example.test`,
            role,
            status: "active",
            password: hash,
        };
        accounts[role] = account;
    }
    accounts.User.resellerId = accounts.Reseller._id;
    accounts.UnassignedUser = {
        _id: new mongoose.Types.ObjectId(),
        username: "UnassignedUser",
        email: "UnassignedUser@example.test",
        role: "User",
        status: "active",
        password: hash,
    };
    await User.collection.insertMany([accounts["Super Admin"], accounts.Reseller, accounts.User, accounts.UnassignedUser]);
    const app = express();
    app.use(express.json()); app.use(cookieParser()); app.use(protectBrowserRequest);
    app.use("/api/auth", authRouter);
    app.use("/api/campaigns", campaignRouter);
    const usersRouter = express.Router();
    usersRouter.post("/:id/impersonate", protect, startFullAccessImpersonation);
    usersRouter.post("/:id/access", protect, impersonateUser);
    usersRouter.post("/exit-preview", protect, exitPreviewMode);
    usersRouter.post("/exit-impersonation", protect, exitFullAccessImpersonation);
    app.use("/api/users", usersRouter);
    app.post("/api/change", protect, (req, res) => { writes++; res.json({ userId: String(req.user._id) }); });
    server = createServer(app); sockets = initSocket(server);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    if (sockets) await new Promise(resolve => sockets.close(resolve));
    if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await mongoose.disconnect(); await mongo?.stop();
});

async function request(path, { jar, cookie = jar?.cookie, bearer, context, expectedAccount = context ? undefined : jar?.userId, expectedSession = context ? undefined : jar?.sessionId, method = "GET", body, appHeader = true, origin: requestOrigin } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (appHeader) headers["X-App-Request"] = "1";
    if (cookie) headers.Cookie = cookie;
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    if (context) headers["X-Account-Context"] = context;
    if (expectedAccount) headers["X-Expected-Account"] = String(expectedAccount);
    if (expectedSession) headers["X-Expected-Session"] = String(expectedSession);
    if (requestOrigin) headers.Origin = requestOrigin;
    const response = await fetch(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = response.headers.get("set-cookie");
    if (jar && setCookie) jar.cookie = setCookie.split(";")[0];
    return { status: response.status, body: await response.json(), setCookie };
}
async function login(role, jar = {}) {
    const response = await request("/api/auth/login", { jar, method: "POST", body: { username: role, password } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    jar.userId = response.body.user.id; jar.sessionId = response.body.currentSession.id;
    return jar;
}
const me = options => request("/api/auth/me", options);

test("only Super Admin can delete campaigns, and deletion still requires a published report", async (t) => {
    async function signIn(role) {
        const userId = accounts[role]._id;
        const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: "1h" });
        const session = await Session.create({ userId, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 3_600_000) });
        t.after(() => Session.deleteOne({ _id: session._id }));
        return { cookie: `token=${token}`, userId, sessionId: session._id };
    }
    const user = await signIn("User");
    const reseller = await signIn("Reseller");
    const admin = await signIn("Super Admin");
    const publishedSpreadsheet = { publishedAt: new Date() };
    const campaigns = [
        { userId: accounts.User._id, status: "pending" },
        { userId: accounts.User._id, status: "completed", publishedSpreadsheet },
        { userId: accounts.Reseller._id, status: "scheduled" },
        { userId: accounts.Reseller._id, status: "failed", publishedSpreadsheet },
    ];
    await Campaign.collection.insertMany(campaigns);
    const remove = (actor, campaign) => request(`/api/campaigns/${campaign._id}`, { jar: actor, method: "DELETE" });

    assert.equal((await remove(user, campaigns[0])).status, 403);
    assert.equal((await remove(user, campaigns[1])).status, 403);
    for (const campaign of campaigns) assert.equal((await remove(reseller, campaign)).status, 403);
    assert.equal(await Campaign.countDocuments({ _id: { $in: campaigns.map(campaign => campaign._id) } }), campaigns.length);

    assert.equal((await remove(admin, campaigns[0])).body.code, "CAMPAIGN_REPORT_REQUIRED");
    assert.equal((await remove(admin, campaigns[1])).status, 200);
    assert.equal(await Campaign.exists({ _id: campaigns[1]._id }), null);
});

test("one cookie identifies every tab, legacy Bearer tokens cannot override it, and login returns no ordinary token", async () => {
    const browser = await login("User");
    const oldToken = browser.cookie.slice(6);
    const admin = await login("Super Admin", browser);
    assert.equal((await me({ jar: browser })).body.user.role, "Super Admin");
    assert.equal((await me({ jar: browser, bearer: oldToken })).body.user.role, "Super Admin");
    assert.equal((await me({ bearer: oldToken })).status, 401);
    const response = await request("/api/auth/login", { jar: browser, method: "POST", body: { username: "Super Admin", password } });
    assert.equal(response.body.token, undefined);
    assert.match(response.setCookie, /HttpOnly/);
    assert.match(response.setCookie, /SameSite=Strict/);
    assert.equal(await Session.exists({ _id: admin.sessionId }), null);
});

test("actions and logout from a stale account tab cannot affect the new signed-in account", async () => {
    const browser = await login("User");
    const oldAccount = browser.userId, oldSession = browser.sessionId;
    await login("Reseller", browser);
    const before = writes;
    const stale = { jar: browser, method: "POST", body: {}, expectedAccount: oldAccount, expectedSession: oldSession };
    const change = await request("/api/change", stale);
    assert.equal(change.status, 409); assert.equal(change.body.code, "BROWSER_SESSION_CHANGED");
    assert.equal(writes, before);
    assert.equal((await request("/api/change", { cookie: browser.cookie, method: "POST", body: {} })).status, 409);
    assert.equal((await request("/api/auth/logout", stale)).status, 409);
    assert.equal((await me({ jar: browser })).body.user.role, "Reseller");
});

test("logout revokes the browser session for every tab, while separate browser profiles remain signed in", async () => {
    const browser = await login("User"), separateProfile = await login("User");
    const tabCookie = browser.cookie;
    assert.equal((await request("/api/auth/logout", { jar: browser, method: "POST", body: {} })).status, 200);
    assert.equal((await me({ cookie: tabCookie })).status, 401);
    assert.equal((await me({ jar: separateProfile })).status, 200);
    assert.equal((await request("/api/auth/logout", { jar: browser, method: "POST", body: {} })).status, 200);
});

test("impersonation is explicit, bound to its manager cookie, and never replaces the normal browser account", async () => {
    const manager = await login("Super Admin"), unrelatedManager = await login("Super Admin");
    const access = await request(`/api/users/${accounts.User._id}/impersonate`, { jar: manager, method: "POST", body: {} });
    assert.equal(access.status, 200); assert.equal(access.setCookie, null);
    const token = access.body.token;
    assert.equal((await me({ jar: manager, context: "impersonation", bearer: token })).body.user.isImpersonation, true);
    assert.equal((await me({ jar: manager })).body.user.role, "Super Admin");
    assert.equal((await me({ jar: manager, bearer: token })).body.user.role, "Super Admin");
    assert.equal((await me({ jar: manager, context: "impersonation" })).status, 401);
    assert.equal((await me({ jar: unrelatedManager, context: "impersonation", bearer: token })).status, 401);
    const ended = await request("/api/users/exit-impersonation", { jar: manager, context: "impersonation", bearer: token, method: "POST", body: {} });
    assert.equal(ended.status, 200); assert.equal(ended.setCookie, null);
    assert.equal((await me({ jar: manager })).status, 200);
    assert.equal((await me({ jar: manager, context: "impersonation", bearer: token })).status, 401);
});

test("preview keeps the manager cookie intact and can exit without exposing the manager token", async () => {
    const manager = await login("Super Admin");
    const preview = await request(`/api/users/${accounts.User._id}/access`, { jar: manager, method: "POST", body: {} });
    assert.equal(preview.status, 200); assert.equal(preview.setCookie, null);
    const decoded = JSON.parse(Buffer.from(preview.body.token.split(".")[1], "base64url").toString());
    assert.equal(decoded.originalAdmin.token, undefined);
    const exit = await request("/api/users/exit-preview", { jar: manager, context: "preview", bearer: preview.body.token, method: "POST", body: {} });
    assert.equal(exit.status, 200); assert.equal(exit.body.token, undefined); assert.equal(exit.setCookie, null);
    assert.equal((await me({ jar: manager })).body.user.role, "Super Admin");
});

test("switching the browser account revokes its dependent account access sessions", async () => {
    const manager = await login("Super Admin");
    const access = await request(`/api/users/${accounts.User._id}/impersonate`, { jar: manager, method: "POST", body: {} });
    const originalCookie = manager.cookie;
    await login("Reseller", manager);
    assert.equal((await me({ cookie: originalCookie, context: "impersonation", bearer: access.body.token })).status, 401);
    assert.equal((await me({ jar: manager, context: "impersonation", bearer: access.body.token })).status, 401);
});

test("cookie-authenticated mutations require the application header and a trusted origin", async () => {
    const browser = await login("User");
    assert.equal((await request("/api/change", { jar: browser, method: "POST", body: {}, appHeader: false })).status, 403);
    assert.equal((await request("/api/change", { jar: browser, method: "POST", body: {}, origin: "https://untrusted.example" })).status, 403);
    assert.equal((await request("/api/change", { jar: browser, method: "POST", body: {}, origin: "http://localhost:5173" })).status, 200);
});

test("WebSockets use the same cookie account and a socket closes when that browser switches accounts", async () => {
    const browser = await login("User");
    const admin = await login("Super Admin");
    const socket = connect(origin, { transports: ["websocket"], reconnection: false, extraHeaders: { Cookie: browser.cookie }, auth: { token: admin.cookie.slice(6) } });
    try {
        await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); });
        assert.equal(sockets.sockets.sockets.get(socket.id).user.role, "User");
        const ended = new Promise(resolve => socket.once("disconnect", resolve));
        await login("Reseller", browser);
        await ended;
        assert.equal(socket.connected, false);
    } finally { socket.disconnect(); }
});

test("login and /sessions enforce platformSettings maxAllowedDevices (5, 2) and deviceEvictionStrategy (fifo/block)", async () => {
    const { default: PlatformSettings } = await import("../models/platformSettings.model.js");
    const targetUser = accounts.User._id;
    try {
        await Session.deleteMany({ userId: targetUser });
        await PlatformSettings.findOneAndUpdate(
            { _id: "platform" },
            { $set: { maxAllowedDevices: 5, deviceEvictionStrategy: "fifo" } },
            { upsert: true }
        );

        const devices = [];
        for (let i = 0; i < 5; i++) devices.push(await login("User"));
        for (const d of devices) assert.equal((await me({ jar: d })).status, 200);

        const sessionsView5 = await request("/api/auth/sessions", { jar: devices[4] });
        assert.equal(sessionsView5.status, 200);
        assert.equal(sessionsView5.body.maxAllowedDevices, 5);
        assert.equal(sessionsView5.body.activeCount, 5);

        const device6 = await login("User");
        assert.equal((await me({ jar: devices[0] })).status, 401);
        for (const d of [...devices.slice(1), device6]) assert.equal((await me({ jar: d })).status, 200);

        await Session.deleteMany({ userId: targetUser });
        await PlatformSettings.findOneAndUpdate(
            { _id: "platform" },
            { $set: { maxAllowedDevices: 2, deviceEvictionStrategy: "fifo" } },
            { upsert: true }
        );
        const d1 = await login("User");
        const d2 = await login("User");
        const d3 = await login("User");
        assert.equal((await me({ jar: d1 })).status, 401);
        assert.equal((await me({ jar: d2 })).status, 200);
        assert.equal((await me({ jar: d3 })).status, 200);
        assert.equal((await request("/api/auth/sessions", { jar: d3 })).body.maxAllowedDevices, 2);

        await PlatformSettings.findOneAndUpdate(
            { _id: "platform" },
            { $set: { maxAllowedDevices: 2, deviceEvictionStrategy: "block" } },
            { upsert: true }
        );
        const blocked = await request("/api/auth/login", { method: "POST", body: { username: "User", password } });
        assert.equal(blocked.status, 403);
        assert.equal(blocked.body.code, "DEVICE_LIMIT_REACHED");
        assert.equal((await me({ jar: d2 })).status, 200);
        assert.equal((await me({ jar: d3 })).status, 200);
    } finally {
        await PlatformSettings.deleteMany({ _id: "platform" });
    }
});

test("reseller full-access impersonation works for assigned users, authenticates sockets, and blocks unassigned users", async () => {
    const reseller = await login("Reseller");
    const forbidden = await request(`/api/users/${accounts.UnassignedUser._id}/impersonate`, { jar: reseller, method: "POST", body: {} });
    assert.equal(forbidden.status, 403);

    const access = await request(`/api/users/${accounts.User._id}/impersonate`, { jar: reseller, method: "POST", body: {} });
    assert.equal(access.status, 200, JSON.stringify(access.body));
    const token = access.body.token;

    const handoffMe = await me({ jar: reseller, context: "impersonation", bearer: token });
    assert.equal(handoffMe.status, 200, JSON.stringify(handoffMe.body));
    assert.equal(handoffMe.body.user.isImpersonation, true);
    assert.equal(handoffMe.body.user.role, "User");
    assert.equal(handoffMe.body.user.originalAdmin.role, "Reseller");

    const socket = connect(origin, {
        transports: ["websocket"],
        reconnection: false,
        extraHeaders: { Cookie: reseller.cookie },
        auth: {
            token,
            context: "impersonation",
            accountId: String(accounts.User._id),
            sessionId: handoffMe.body.currentSession.id,
        },
    });
    try {
        await new Promise((resolve, reject) => {
            socket.once("connect", resolve);
            socket.once("connect_error", reject);
        });
        assert.equal(sockets.sockets.sockets.get(socket.id).user.role, "User");
    } finally {
        socket.disconnect();
    }

    const ended = await request("/api/users/exit-impersonation", { jar: reseller, context: "impersonation", bearer: token, method: "POST", body: {} });
    assert.equal(ended.status, 200);
    assert.equal((await me({ jar: reseller, context: "impersonation", bearer: token })).status, 401);
});

test("managers can open blocked and expired accounts via impersonation handoff with read-only access and clean exit", async () => {
    const admin = await login("Super Admin");
    const reseller = await login("Reseller");
    const blockedUser = {
        _id: new mongoose.Types.ObjectId(),
        username: "BlockedManagedUser",
        email: "blocked-managed@example.test",
        role: "User",
        status: "blocked",
        resellerId: accounts.Reseller._id,
        password: accounts.User.password,
    };
    const expiredReseller = {
        _id: new mongoose.Types.ObjectId(),
        username: "ExpiredManagedReseller",
        email: "expired-managed@example.test",
        role: "Reseller",
        status: "active",
        expiresAt: new Date(Date.now() - 60_000),
        password: accounts.Reseller.password,
    };
    await User.collection.insertMany([blockedUser, expiredReseller]);

    const resellerAccess = await request(`/api/users/${blockedUser._id}/impersonate`, { jar: reseller, method: "POST", body: {} });
    assert.equal(resellerAccess.status, 200, JSON.stringify(resellerAccess.body));
    assert.equal(resellerAccess.body.user.isBlocked, true);
    const blockedMe = await me({ jar: reseller, context: "impersonation", bearer: resellerAccess.body.token });
    assert.equal(blockedMe.status, 200);
    assert.equal(blockedMe.body.user.isImpersonation, true);
    assert.equal(blockedMe.body.user.isBlocked, true);
    const blockedWrite = await request("/api/change", { jar: reseller, context: "impersonation", bearer: resellerAccess.body.token, method: "POST", body: {} });
    assert.equal(blockedWrite.status, 403);
    assert.equal(blockedWrite.body.isAccountBlocked, true);
    const blockedExit = await request("/api/users/exit-impersonation", { jar: reseller, context: "impersonation", bearer: resellerAccess.body.token, method: "POST", body: {} });
    assert.equal(blockedExit.status, 200);

    const adminAccess = await request(`/api/users/${expiredReseller._id}/impersonate`, { jar: admin, method: "POST", body: {} });
    assert.equal(adminAccess.status, 200, JSON.stringify(adminAccess.body));
    assert.equal(adminAccess.body.user.isExpired, true);
    const expiredMe = await me({ jar: admin, context: "impersonation", bearer: adminAccess.body.token });
    assert.equal(expiredMe.status, 200);
    assert.equal(expiredMe.body.user.isImpersonation, true);
    assert.equal(expiredMe.body.user.isExpired, true);
    const expiredExit = await request("/api/users/exit-impersonation", { jar: admin, context: "impersonation", bearer: adminAccess.body.token, method: "POST", body: {} });
    assert.equal(expiredExit.status, 200);
});
