import { lstat, readFile, readdir, realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { v2 as cloudinary } from "cloudinary";
import dotenv from "dotenv";
import mongoose from "mongoose";

const usage = `Preview from the repository root:
  node backend/scripts/reset-platform-data.js --db NAME --env backend/.env

Preview from backend/scripts:
  node reset-platform-data.js --db NAME --env ../.env

Replace NAME with the database name in MONGO_URI. Use the env file for the
instance you intend to reset, or omit --env if MONGO_URI is already set.
Add --apply --confirm "DELETE NAME" to perform the reset.
Optional cleanup arguments: --app-dir DIR and --cloud-name NAME.

The default is a read-only preview. Use the production application's working
directory for --app-dir to also clear local uploads and private files. Use
--cloud-name only for a Cloudinary environment dedicated to this platform
instance. Supply MONGO_URI and, for Cloudinary, its credentials in the
environment or the named env file. Stop the app and workers and take a backup
before applying. MongoDB reset access includes deletion from audit collections.`;

const platformCollections = new Set([
    "audit_events", "audit_heads", "campaigns", "campaignspreadsheetchunks", "contacts",
    "creditauditjobs", "creditauditstates", "creditbalanceresults", "creditcaseevents", "creditcases",
    "creditoperations", "creditpurchaserates", "creditpurchases", "creditrecoveries", "creditrepairplans",
    "creditrepairs", "groups", "notificationevents", "notificationpreferences", "notifications",
    "numberfilterrequests", "numberfilterrowchunks", "platformsettings", "pushdeliveries",
    "pushsubscriptions", "reviewpins", "sessions", "supportattachments", "supportconversations",
    "supportmessages", "templates", "trackednumbers", "transactions", "wallets",
]);

const superAdmin = { role: "Super Admin" };
const adminFields = {
    _id: 1, username: 1, usernameLower: 1, email: 1, password: 1, role: 1,
    status: 1, expiresAt: 1, isBlocked: 1, isExpired: 1,
};

const cloudScopes = [
    ["campaigns/images/", "image", "upload"], ["campaigns/video/", "video", "upload"],
    ["campaigns/audio/", "video", "upload"], ["campaigns/documents/", "raw", "upload"],
    // Older campaign uploads used `${field}s` as their folder.
    ["imagess/", "image", "upload"], ["videos/", "image", "upload"], ["videos/", "video", "upload"],
    ["audios/", "image", "upload"], ["audios/", "video", "upload"], ["documentss/", "raw", "upload"],
    ["profile-pictures/", "image", "upload"], ["white-label-logos/", "image", "upload"],
    ["payment_proofs_private/", "image", "private"], ["payment_proofs_private/", "raw", "private"],
    ["report_archives_private/", "raw", "authenticated"],
].map(([prefix, resource_type, type]) => ({ prefix, resource_type, type, timeout: 30_000 }));

const proofFilename = /^proof_\d+_[a-f0-9]{32}\.(?:jpg|jpeg|png|webp|pdf)$/i;

async function listFiles(directory, filter = null) {
    const resolved = await realpath(directory).catch(error => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
    if (!resolved) return [];
    if (path.relative(directory, resolved) || !(await lstat(directory)).isDirectory()) {
        throw new Error(`Expected a real directory at ${directory}.`);
    }

    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isFile() && (!filter || filter.test(entry.name))) files.push(file);
        else if (entry.isDirectory() && !filter) files.push(...await listFiles(file));
    }
    return files;
}

async function listLocalFiles(appDir, proofDirectory) {
    const root = await realpath(appDir);
    if (root === path.parse(root).root) throw new Error("Use the app directory for --app-dir.");

    const directories = new Set([
        path.join(root, "storage/payment_proofs_private"),
        path.join(root, "backend/storage/payment_proofs_private"),
    ]);
    if (proofDirectory) directories.add(path.resolve(root, proofDirectory));
    const files = [
        ...await listFiles(path.join(root, "uploads")),
        ...await listFiles(path.join(root, "storage/support_private")),
    ];
    for (const directory of directories) files.push(...await listFiles(directory, proofFilename));
    return [...new Set(files)];
}

async function listCloudAssets() {
    const groups = [];
    for (const scope of cloudScopes) {
        const ids = [];
        let cursor;
        do {
            const page = await cloudinary.api.resources({ ...scope, max_results: 500, next_cursor: cursor });
            for (const { public_id: id } of page.resources) {
                if (!id.startsWith(scope.prefix)) throw new Error("Unexpected Cloudinary asset prefix.");
                ids.push(id);
            }
            cursor = page.next_cursor;
        } while (cursor);
        groups.push({ scope, ids });
    }
    return groups;
}

async function removeCloudAssets(groups) {
    for (const { scope, ids } of groups) {
        const { prefix, ...options } = scope;
        for (let offset = 0; offset < ids.length; offset += 100) {
            const batch = ids.slice(offset, offset + 100);
            const result = await cloudinary.api.delete_resources(batch, { ...options, invalidate: true });
            if (batch.some(id => !["deleted", "not_found"].includes(result.deleted?.[id]))) {
                throw new Error(`Cloudinary could not confirm deletion for ${prefix}.`);
            }
        }
    }
}

async function inspectDatabase(db, session) {
    const users = db.collection("users");
    const options = { session, projection: { _id: 1 } };
    const login = await users.findOne({
        ...superAdmin,
        username: { $type: "string", $ne: "" },
        password: /^\$2[ab]\$\d{2}\$[./A-Za-z0-9]{53}$/,
        status: { $nin: ["blocked", "expired"] },
        isBlocked: { $ne: true },
        isExpired: { $ne: true },
        $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
    }, options);
    if (!login) throw new Error("No usable Super Admin account was found. Reset aborted.");
    return users;
}

async function resetDatabase(client, db, names) {
    await client.withSession(session => session.withTransaction(async () => {
        const users = await inspectDatabase(db, session);
        for (const name of names) await db.collection(name).deleteMany({}, { session });
        await users.deleteMany({ role: { $ne: superAdmin.role } }, { session });
        // Project in MongoDB to preserve the stored bcrypt hashes without reading them.
        await users.updateMany(superAdmin, [{ $project: adminFields }], { session });
        await inspectDatabase(db, session);
    }, { readPreference: "primary", writeConcern: { w: "majority" } }));
}

async function main() {
    const { values } = parseArgs({ options: {
        help: { type: "boolean" }, db: { type: "string" }, env: { type: "string" },
        "app-dir": { type: "string" }, "cloud-name": { type: "string" },
        apply: { type: "boolean" }, confirm: { type: "string" },
    } });
    if (values.help || process.argv.length === 2) {
        console.log(usage);
        return;
    }
    if (!values.db || ["admin", "config", "local"].includes(values.db.toLowerCase())) {
        throw new Error(`An explicit application database name is required.\n\n${usage}`);
    }
    if (values.apply && values.confirm !== `DELETE ${values.db}`) {
        throw new Error(`Apply requires --confirm "DELETE ${values.db}".`);
    }

    const env = { ...process.env, ...(values.env ? dotenv.parse(await readFile(values.env)) : {}) };
    const mongoUri = env.MONGO_URI?.trim();
    if (!mongoUri) throw new Error("Set MONGO_URI or pass the intended --env file.");

    const cloudName = values["cloud-name"];
    if (cloudName) {
        if (cloudName !== env.CLOUDINARY_CLOUD_NAME?.trim() || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
            throw new Error("The Cloudinary name must match the configured cloud and have valid credentials.");
        }
        cloudinary.config({ cloud_name: cloudName, api_key: env.CLOUDINARY_API_KEY, api_secret: env.CLOUDINARY_API_SECRET });
    }

    const client = new mongoose.mongo.MongoClient(mongoUri, { serverSelectionTimeoutMS: 10_000 });
    try {
        const db = client.db();
        if (db.databaseName !== values.db) {
            throw new Error(`MONGO_URI selects database "${db.databaseName}", but --db specifies "${values.db}". Check the environment and database name.`);
        }
        await client.connect();
        const users = await inspectDatabase(db);
        const collections = await db.listCollections({ type: "collection" }, { nameOnly: true }).toArray();
        const names = collections.map(collection => collection.name).sort();
        const selected = names.filter(name => platformCollections.has(name));
        const other = names.filter(name => name !== "users" && !platformCollections.has(name) && !name.startsWith("system."));
        const localFiles = values["app-dir"] ? await listLocalFiles(values["app-dir"], env.PAYMENT_PROOF_STORAGE_DIR) : [];
        const cloudAssets = cloudName ? await listCloudAssets() : [];

        console.log(`${values.apply ? "Reset" : "Dry run"} for MongoDB database ${db.databaseName}`);
        console.log(`Super Admin accounts retained: ${await users.countDocuments(superAdmin)}`);
        console.log(`Other accounts to delete: ${await users.countDocuments({ role: { $ne: superAdmin.role } })}`);
        for (const name of selected) console.log(`${name}: ${await db.collection(name).countDocuments()}`);
        if (other.length) console.log(`Collections outside the platform list: ${other.join(", ")}`);
        console.log(values["app-dir"] ? `Local files to delete: ${localFiles.length}` : "Local file cleanup requires --app-dir.");
        console.log(cloudName ? `Cloudinary assets to delete: ${cloudAssets.reduce((count, group) => count + group.ids.length, 0)}` : "Cloudinary cleanup requires --cloud-name.");
        if (!values.apply) return;

        await resetDatabase(client, db, selected);
        console.log("MongoDB reset committed. Existing sessions were deleted.");
        for (const file of localFiles) {
            await unlink(file).catch(error => { if (error.code !== "ENOENT") throw error; });
        }
        await removeCloudAssets(cloudAssets);
        console.log("Reset completed for the selected stores.");
    } finally {
        await client.close();
    }
}

main().catch(error => {
    const detail = error instanceof mongoose.mongo.MongoError || error.http_code
        ? `Storage operation failed (${error.codeName || error.code || error.http_code || error.name}).`
        : error.message;
    console.error(`Platform reset failed. ${detail}`);
    process.exitCode = 1;
});
