import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, mkdir, writeFile, access, rm } from "node:fs/promises";
import os from "node:os";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

Object.assign(process.env, {
    MONGO_URI: "mongodb://127.0.0.1/branding-test",
    JWT_SECRET: "branding-test-secret",
    REDIS_HOST: "127.0.0.1",
    REDIS_PORT: "6379",
    REDIS_PASSWORD: "test",
    AUDIT_SIGNING_KEY: "branding-test-audit-key-at-least-32-bytes",
    DOTENV_CONFIG_QUIET: "true",
});

const { default: userModel } = await import("../models/user.model.js");
const { Notification } = await import("../models/notification.model.js");
const {
    deleteBrandLogoFile,
    removeResellerLogo,
    updateResellerBranding,
    requestResellerSubdomain,
    cancelResellerSubdomainRequest,
    getSubdomainRequests,
    reviewSubdomainRequest,
    resolveBranding,
} = await import("./branding.controller.js");

test("deleteBrandLogoFile deletes owned local logo files and ignores foreign or traversal paths", async (t) => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "branding-logo-test-"));
    const originalCwd = process.cwd();
    t.after(async () => {
        process.chdir(originalCwd);
        await rm(tmpRoot, { recursive: true, force: true });
    });

    const uploadDir = path.join(tmpRoot, "uploads", "white-label-logos");
    await mkdir(uploadDir, { recursive: true });
    const ownedName = "logo_reseller1_11111111-2222-3333-4444-555555555555.webp";
    const otherName = "logo_other_11111111-2222-3333-4444-555555555555.webp";
    await writeFile(path.join(uploadDir, ownedName), "owned");
    await writeFile(path.join(uploadDir, otherName), "other");
    process.chdir(tmpRoot);

    await deleteBrandLogoFile("reseller1", `/uploads/white-label-logos/${ownedName}`);
    await assert.rejects(() => access(path.join(uploadDir, ownedName)));

    await deleteBrandLogoFile("reseller1", `/uploads/white-label-logos/${otherName}`);
    await access(path.join(uploadDir, otherName));

    await deleteBrandLogoFile("reseller1", `/uploads/white-label-logos/../white-label-logos/${otherName}`);
    await access(path.join(uploadDir, otherName));
});

test("removeResellerLogo enforces active white-label access and removes the logo when active", async (t) => {
    const expiredReseller = {
        _id: "reseller-expired",
        role: "Reseller",
        whiteLabel: { enabled: true, expiresAt: new Date(Date.now() - 60_000), logoUrl: "/uploads/white-label-logos/logo_reseller-expired_abc.webp" },
        async save() { assert.fail("Expired reseller should not save"); },
    };

    let currentMock = expiredReseller;
    t.mock.method(userModel, "findById", async () => currentMock);
    const expiredRes = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await removeResellerLogo({ user: { _id: "reseller-expired" } }, expiredRes);
    assert.equal(expiredRes.statusCode, 403);
    assert.equal(expiredRes.body.success, false);

    let saved = false;
    const activeReseller = {
        _id: "reseller-active",
        role: "Reseller",
        whiteLabel: { enabled: true, expiresAt: null, logoUrl: "" },
        async save() { saved = true; },
    };
    currentMock = activeReseller;
    const activeRes = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await removeResellerLogo({ user: { _id: "reseller-active" } }, activeRes);
    assert.equal(activeRes.statusCode, 200);
    assert.equal(activeRes.body.success, true);
    assert.equal(saved, true);
});

test("main platform host panel.ddsoftware.in is reserved and reseller subdomains or custom domains resolve cleanly", async () => {
    const { extractSubdomain, resolveBrandingCandidates, validateSubdomain } = await import("../helpers/subdomain.helper.js");
    assert.equal(validateSubdomain("panel").valid, false);
    assert.equal(validateSubdomain("panel.ddsoftware.in").valid, false);
    assert.equal(validateSubdomain("portal.mybrand.com").valid, true);
    assert.equal(validateSubdomain("portal.mybrand.com").normalized, "portal.mybrand.com");
    assert.equal(validateSubdomain("https://CRM.MyBrand.IN/").normalized, "crm.mybrand.in");
    assert.equal(validateSubdomain("bad..domain.com").valid, false);
    assert.equal(validateSubdomain(".leading.com").valid, false);
    assert.equal(extractSubdomain("panel.ddsoftware.in"), null);
    assert.equal(extractSubdomain("acme.panel.ddsoftware.in"), "acme");
    assert.equal(extractSubdomain("acme.ddsoftware.in"), "acme");
    assert.deepEqual(resolveBrandingCandidates("crm", "crm.mybrand.com"), ["crm", "crm.mybrand.com"]);
    assert.deepEqual(resolveBrandingCandidates("", "panel.ddsoftware.in"), []);
});

test("reseller subdomain requests require approval before going live and Super Admin can approve or reject", async (t) => {
    t.mock.restoreAll();
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri(), { autoIndex: false });
    try {
        await Promise.all([userModel.createIndexes(), Notification.init()]);
        const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

        const admin = await userModel.create({
            username: "SuperAdminSubdomain",
            email: "admin-sub@example.test",
            password: "password123",
            role: "Super Admin",
        });
        const resellerA = await userModel.create({
            username: "ResellerAlpha",
            email: "alpha@example.test",
            password: "password123",
            role: "Reseller",
            whiteLabel: { enabled: true },
        });
        const resellerB = await userModel.create({
            username: "ResellerBeta",
            email: "beta@example.test",
            password: "password123",
            role: "Reseller",
            whiteLabel: { enabled: true },
        });

        // Direct update via branding PATCH is blocked for resellers
        const bypassAttempt = mockRes();
        await updateResellerBranding({ user: { _id: resellerA._id }, body: { subdomain: "alpha" } }, bypassAttempt);
        assert.equal(bypassAttempt.statusCode, 403);

        // Reseller A requests "alpha"
        const reqRes = mockRes();
        await requestResellerSubdomain({ user: { _id: resellerA._id }, body: { subdomain: "Alpha" } }, reqRes);
        assert.equal(reqRes.statusCode, 200, JSON.stringify(reqRes.body));
        assert.equal(reqRes.body.branding.subdomain, "");
        assert.equal(reqRes.body.branding.subdomainRequest.status, "pending");
        assert.equal(reqRes.body.branding.subdomainRequest.requestedSubdomain, "alpha");

        // While pending, resolveBranding does NOT activate the subdomain
        const unresolved = mockRes();
        await resolveBranding({ query: { subdomain: "alpha" }, headers: {} }, unresolved);
        assert.equal(unresolved.statusCode, 200);
        assert.notEqual(String(unresolved.body.branding.resellerId || ""), String(resellerA._id));

        // Another reseller cannot request the same pending subdomain
        const conflictReq = mockRes();
        await requestResellerSubdomain({ user: { _id: resellerB._id }, body: { subdomain: "alpha" } }, conflictReq);
        assert.equal(conflictReq.statusCode, 409);

        // Super Admin lists pending requests
        const listRes = mockRes();
        await getSubdomainRequests({ query: { status: "pending" } }, listRes);
        assert.equal(listRes.statusCode, 200);
        assert.equal(listRes.body.requests.length, 1);
        assert.equal(listRes.body.requests[0].requestedSubdomain, "alpha");

        // Super Admin approves Reseller A's request
        const approveRes = mockRes();
        await reviewSubdomainRequest(
            {
                params: { resellerId: String(resellerA._id) },
                body: { decision: "approve" },
                user: { _id: admin._id, role: "Super Admin", username: admin.username },
            },
            approveRes
        );
        assert.equal(approveRes.statusCode, 200);
        assert.equal(approveRes.body.reseller.whiteLabel.subdomain, "alpha");
        assert.equal(approveRes.body.reseller.whiteLabel.subdomainRequest.status, "approved");

        // Once approved, resolveBranding serves Reseller A
        const resolved = mockRes();
        await resolveBranding({ query: { subdomain: "alpha" }, headers: {} }, resolved);
        assert.equal(resolved.statusCode, 200);
        assert.equal(resolved.body.branding.isWhiteLabeled, true);
        assert.equal(resolved.body.branding.subdomain, "alpha");

        // Reseller A requests a subdomain change; reject preserves active "alpha"
        const changeReq = mockRes();
        await requestResellerSubdomain({ user: { _id: resellerA._id }, body: { subdomain: "alpha-new" } }, changeReq);
        assert.equal(changeReq.statusCode, 200);
        assert.equal(changeReq.body.branding.subdomain, "alpha");
        assert.equal(changeReq.body.branding.subdomainRequest.status, "pending");

        const rejectRes = mockRes();
        await reviewSubdomainRequest(
            {
                params: { resellerId: String(resellerA._id) },
                body: { decision: "reject", rejectionReason: "Name reserved for another brand." },
                user: { _id: admin._id, role: "Super Admin", username: admin.username },
            },
            rejectRes
        );
        assert.equal(rejectRes.statusCode, 200);
        assert.equal(rejectRes.body.reseller.whiteLabel.subdomain, "alpha");
        assert.equal(rejectRes.body.reseller.whiteLabel.subdomainRequest.status, "rejected");
        assert.equal(rejectRes.body.reseller.whiteLabel.subdomainRequest.rejectionReason, "Name reserved for another brand.");

        // Reseller B submits and then cancels their own request
        const betaReq = mockRes();
        await requestResellerSubdomain({ user: { _id: resellerB._id }, body: { subdomain: "beta-brand" } }, betaReq);
        assert.equal(betaReq.statusCode, 200);
        const cancelRes = mockRes();
        await cancelResellerSubdomainRequest({ user: { _id: resellerB._id } }, cancelRes);
        assert.equal(cancelRes.statusCode, 200);
        assert.equal(cancelRes.body.branding.subdomainRequest.status, "none");
        assert.equal(cancelRes.body.branding.subdomainRequest.requestedSubdomain, "");

        // Reseller B requests a dotted subdomain/domain and Super Admin approves it
        const dottedReq = mockRes();
        await requestResellerSubdomain({ user: { _id: resellerB._id }, body: { subdomain: "portal.beta-agency.com" } }, dottedReq);
        assert.equal(dottedReq.statusCode, 200, JSON.stringify(dottedReq.body));
        assert.equal(dottedReq.body.branding.subdomainRequest.requestedSubdomain, "portal.beta-agency.com");

        const approveDotted = mockRes();
        await reviewSubdomainRequest(
            {
                params: { resellerId: String(resellerB._id) },
                body: { decision: "approve" },
                user: { _id: admin._id, role: "Super Admin", username: admin.username },
            },
            approveDotted
        );
        assert.equal(approveDotted.statusCode, 200);
        assert.equal(approveDotted.body.reseller.whiteLabel.subdomain, "portal.beta-agency.com");

        const resolvedDotted = mockRes();
        await resolveBranding({ query: { subdomain: "portal", host: "portal.beta-agency.com" }, headers: {} }, resolvedDotted);
        assert.equal(resolvedDotted.statusCode, 200);
        assert.equal(resolvedDotted.body.branding.isWhiteLabeled, true);
        assert.equal(resolvedDotted.body.branding.subdomain, "portal.beta-agency.com");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
});
