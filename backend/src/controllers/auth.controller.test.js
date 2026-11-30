import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/auth-controller-test",
    JWT_SECRET: "auth-controller-test-secret",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: "test",
    AUDIT_SIGNING_KEY: "auth-controller-test-audit-key-at-least-32-bytes",
    DOTENV_CONFIG_QUIET: "true",
});

const { default: User } = await import("../models/user.model.js");
const { default: Session } = await import("../models/session.model.js");
const { Notification, NotificationPreference, PushSubscription, PushDelivery } = await import("../models/notification.model.js");
const { login, forgotPassword } = await import("./auth.controller.js");

let mongo;

function mockResponse() {
    return {
        statusCode: 200,
        body: null,
        cookies: {},
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        cookie(name, value, options) { this.cookies[name] = { value, options }; },
    };
}

before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    await User.createIndexes();
    await Session.init();
    await Promise.all([Notification.init(), NotificationPreference.init(), PushSubscription.init(), PushDelivery.init()]);

    const admin = await User.create({
        username: "MainAdmin",
        email: "admin@example.test",
        password: "AdminPassword123",
        role: "Super Admin",
    });

    await User.create({
        username: "rahul_client",
        email: "shared-login@example.test",
        password: "ClientPassword123",
        role: "User",
        createdBy: admin._id,
    });
});

after(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
});

test("login authenticates with username only and rejects email payloads or email strings", async () => {
    const emailFieldOnly = mockResponse();
    await login({ body: { email: "shared-login@example.test", password: "ClientPassword123" }, headers: {} }, emailFieldOnly);
    assert.equal(emailFieldOnly.statusCode, 400);
    assert.match(emailFieldOnly.body.message, /username/i);

    const emailAsUsername = mockResponse();
    await login({ body: { username: "shared-login@example.test", password: "ClientPassword123" }, headers: {} }, emailAsUsername);
    assert.equal(emailAsUsername.statusCode, 400);
    assert.equal(emailAsUsername.body.message, "Invalid credentials");

    const ok = mockResponse();
    await login({ body: { username: "  rahul_client  ", password: "ClientPassword123" }, headers: {} }, ok);
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.body.success, true);
    assert.equal(ok.body.user.username, "rahul_client");
});

test("forgotPassword matches only by username and ignores email payloads", async () => {
    const missing = mockResponse();
    await forgotPassword({ body: { email: "shared-login@example.test" } }, missing);
    assert.equal(missing.statusCode, 400);
    assert.match(missing.body.message, /username/i);

    const legacyIdentifierField = mockResponse();
    await forgotPassword({ body: { identifier: "rahul_client" } }, legacyIdentifierField);
    assert.equal(legacyIdentifierField.statusCode, 400);

    const emailInUsername = mockResponse();
    await forgotPassword({ body: { username: "shared-login@example.test" } }, emailInUsername);
    assert.equal(emailInUsername.statusCode, 200);
    assert.equal(await Notification.countDocuments({ fieldKey: "password-reset" }), 0);

    const byUsername = mockResponse();
    await forgotPassword({ body: { username: "RAHUL_CLIENT" } }, byUsername);
    assert.equal(byUsername.statusCode, 200);
    assert.match(byUsername.body.message, /username/i);
    assert.equal(await Notification.countDocuments({ fieldKey: "password-reset" }), 1);
});
