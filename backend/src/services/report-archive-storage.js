import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import mongoose from "mongoose";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.config.js";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
// Base64 expands a 6 MiB part to 8 MiB before the JSON quotes.
const partBytes = 6 * 1024 * 1024;
const folder = "report_archives_private";
const fileIdPattern = /^report_archives_private\/(?:campaign|filtering)_[a-f0-9]{24}_(?:draft|published|submitted)_[a-f0-9]{64}_\d+\.json$/;
const downloadError = () => Object.assign(new Error("Archived report rows are temporarily unavailable."), { statusCode: 503 });
const digest = buffer => createHash("sha256").update(buffer).digest("hex");

export const reportRowArchiveSchema = new mongoose.Schema({
    parts: { type: [String], required: true },
    sha256: { type: String, required: true },
    rowCount: { type: Number, required: true },
    archivedAt: { type: Date, required: true },
}, { _id: false });

export function reportArchiveStorageConfigured() {
    return isCloudinaryConfigured() && process.env.USE_CLOUDINARY !== "false";
}

async function uploadPart(publicId, bytes) {
    await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
            public_id: publicId, filename: "report-rows.json", resource_type: "raw", type: "authenticated", overwrite: false, timeout: 30_000,
        }, (error, result) => {
            if (error || result?.public_id !== publicId) {
                reject(new Error("Private report archive upload failed."));
            } else resolve();
        });
        stream.on("error", () => reject(new Error("Private report archive upload failed.")));
        stream.end(JSON.stringify(bytes.toString("base64")));
    });
}

async function downloadPart(publicId) {
    if (!fileIdPattern.test(publicId)) throw downloadError();
    const url = cloudinary.utils.private_download_url(publicId, "", {
        resource_type: "raw", type: "authenticated", expires_at: Math.floor(Date.now() / 1000) + 300,
    });
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: "error" });
    if (!response.ok) throw downloadError();
    const encoded = await response.json();
    if (typeof encoded !== "string" || encoded.length > partBytes * 4 / 3) throw downloadError();
    return Buffer.from(encoded, "base64");
}

export async function loadArchivedReportRows(archive) {
    if (!isCloudinaryConfigured() || !archive?.parts?.length) throw downloadError();
    try {
        const parts = [];
        for (const file of archive.parts) parts.push(await downloadPart(file));
        const compressed = Buffer.concat(parts);
        if (digest(compressed) !== archive.sha256) throw downloadError();
        const rows = mongoose.mongo.BSON.EJSON.parse((await decompress(compressed)).toString("utf8"));
        if (!Array.isArray(rows) || rows.length !== archive.rowCount) throw downloadError();
        return rows;
    } catch {
        throw downloadError();
    }
}

export async function storeReportRowsArchive({ type, ownerId, kind, rows, now }) {
    if (!reportArchiveStorageConfigured()) throw new Error("Private report archive storage is unavailable.");
    const compressed = await compress(mongoose.mongo.BSON.EJSON.stringify(rows));
    const sha256 = digest(compressed);
    const parts = [];
    const prefix = folder + "/" + [type, String(ownerId), kind, sha256].join("_");
    for (let offset = 0; offset < compressed.length; offset += partBytes) {
        const file = prefix + "_" + parts.length + ".json";
        if (!fileIdPattern.test(file)) throw new Error("Invalid report archive identity.");
        await uploadPart(file, compressed.subarray(offset, offset + partBytes));
        parts.push(file);
    }
    const archive = { parts, sha256, rowCount: rows.length, archivedAt: now };
    // Use the same private download path as the report readers before replacing MongoDB rows.
    await loadArchivedReportRows(archive);
    return archive;
}
