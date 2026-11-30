import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/create-super-admin-test",
    DOTENV_CONFIG_QUIET: "true",
});

delete process.env.AUDIT_SIGNING_KEY;

const { createSuperAdminAccount, DEFAULT_SUPER_ADMIN, parseCreateSuperAdminArgs } = await import("./create-super-admin.js");
const { default: User } = await import("../src/models/user.model.js");

let mongo;

before(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    await User.init();
});

after(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
});

test("parseCreateSuperAdminArgs uses defaults SuperAdmin and Admin@215# and resolves .env.production", () => {
    const parsed = parseCreateSuperAdminArgs([]);
    assert.equal(parsed.username, "SuperAdmin");
    assert.equal(parsed.password, "Admin@215#");
    assert.equal(parsed.resetPassword, false);
    assert.match(parsed.envFile, /\.env(\.production)?$/);

    const devParsed = parseCreateSuperAdminArgs(["--dev", "--reset-password"]);
    assert.equal(devParsed.resetPassword, true);
    assert.match(devParsed.envFile, /[\\/]\.env$/);
});

test("createSuperAdminAccount creates SuperAdmin, skips duplicates by default, and supports --reset-password", async () => {
    const first = await createSuperAdminAccount();
    assert.equal(first.status, "created");
    assert.equal(first.user.username, "SuperAdmin");
    assert.equal(first.user.role, "Super Admin");
    assert.equal(first.user.status, "active");

    const saved = await User.findById(first.user.id).select("+password +usernameLower");
    assert.equal(saved.usernameLower, "superadmin");
    assert.equal(await saved.comparePassword(DEFAULT_SUPER_ADMIN.password), true);

    const duplicate = await createSuperAdminAccount();
    assert.equal(duplicate.status, "already_exists");

    const updated = await createSuperAdminAccount({
        password: "NewPassword@999",
        resetPassword: true,
    });
    assert.equal(updated.status, "updated");
    const refreshed = await User.findById(first.user.id).select("+password");
    assert.equal(await refreshed.comparePassword("NewPassword@999"), true);
});
