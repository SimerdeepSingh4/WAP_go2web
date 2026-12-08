import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

const COMPRESSIBLE_TYPE = /^(?:text\/|application\/(?:json|javascript|x-javascript|ecmascript|xml|wasm)|image\/svg\+xml)|[+](?:json|xml)\b/i;
const GZIP_OPTIONS = { level: zlib.constants.Z_DEFAULT_COMPRESSION > 0 ? 4 : 4 };
const MIN_BYTES = 1024;
const STATIC_CACHE_MIME = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
};

export function createStaticGzipCache(rootDir, { cacheControl = "public, max-age=31536000, immutable", maxFileBytes = 2 * 1024 * 1024, maxEntries = 128 } = {}) {
    const resolvedRoot = path.resolve(rootDir);
    const cache = new Map();
    const pending = new Map();

    async function loadEntry(relativePath) {
        const cleanRel = relativePath.replace(/^\/+/, "");
        if (!cleanRel || cleanRel.includes("\0")) return null;
        const absPath = path.resolve(resolvedRoot, cleanRel);
        if (absPath !== resolvedRoot && !absPath.startsWith(`${resolvedRoot}${path.sep}`)) return null;
        const ext = path.extname(absPath).toLowerCase();
        const contentType = STATIC_CACHE_MIME[ext];
        if (!contentType) return null;

        let stat;
        try {
            stat = await fsp.stat(absPath);
        } catch {
            return null;
        }
        if (!stat.isFile() || stat.size > maxFileBytes) return null;

        const existing = cache.get(absPath);
        if (existing && existing.mtimeMs === stat.mtimeMs && existing.size === stat.size) {
            return existing;
        }

        const raw = await fsp.readFile(absPath);
        const gzip = raw.length >= MIN_BYTES
            ? await new Promise((resolve, reject) => zlib.gzip(raw, { level: 6 }, (err, out) => (err ? reject(err) : resolve(out))))
            : null;
        const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
        const entry = { raw, gzip, etag, contentType, mtimeMs: stat.mtimeMs, size: stat.size };
        if (cache.size >= maxEntries) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey) cache.delete(oldestKey);
        }
        cache.set(absPath, entry);
        return entry;
    }

    function getEntry(relativePath) {
        if (pending.has(relativePath)) return pending.get(relativePath);
        const promise = loadEntry(relativePath).finally(() => pending.delete(relativePath));
        pending.set(relativePath, promise);
        return promise;
    }

    return async function staticGzipMiddleware(req, res, next) {
        if ((req.method !== "GET" && req.method !== "HEAD") || req.headers.range) return next();
        let pathname;
        try {
            pathname = decodeURIComponent(req.path || "/");
        } catch {
            return next();
        }
        try {
            const entry = await getEntry(pathname);
            if (!entry) return next();

            res.setHeader("Content-Type", entry.contentType);
            res.setHeader("Cache-Control", cacheControl);
            res.setHeader("ETag", entry.etag);
            appendVary(res, "Accept-Encoding");

            const ifNoneMatch = String(req.headers["if-none-match"] || "");
            if (ifNoneMatch && ifNoneMatch.split(",").some((tag) => { const t = tag.trim(); return t === "*" || t === entry.etag; })) {
                res.statusCode = 304;
                return res.end();
            }

            const acceptsGzip = /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
            const payload = acceptsGzip && entry.gzip ? entry.gzip : entry.raw;
            if (acceptsGzip && entry.gzip) {
                res.setHeader("Content-Encoding", "gzip");
            }
            res.setHeader("Content-Length", String(payload.length));
            if (req.method === "HEAD") return res.end();
            return res.end(payload);
        } catch {
            return next();
        }
    };
}

export function createHtmlCacheResponder(htmlFilePath) {
    const absPath = path.resolve(htmlFilePath);
    let cached = null;
    return async function sendCachedHtml(req, res) {
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        try {
            const stat = await fsp.stat(absPath);
            if (!cached || cached.stat.ino !== stat.ino || cached.stat.ctimeMs !== stat.ctimeMs
                || cached.stat.mtimeMs !== stat.mtimeMs || cached.stat.size !== stat.size) {
                const raw = await fsp.readFile(absPath);
                cached = { stat, raw, gzip: raw.length >= MIN_BYTES ? zlib.gzipSync(raw, { level: 6 }) : null };
            }
        } catch {
            return res.sendFile(absPath, { cacheControl: false });
        }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        appendVary(res, "Accept-Encoding");
        const acceptsGzip = /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
        const payload = acceptsGzip && cached.gzip ? cached.gzip : cached.raw;
        if (acceptsGzip && cached.gzip) {
            res.setHeader("Content-Encoding", "gzip");
        }
        res.setHeader("Content-Length", String(payload.length));
        if (req.method === "HEAD") return res.end();
        return res.end(payload);
    };
}

function isCompressible(res) {
    const encoding = res.getHeader("Content-Encoding");
    if (encoding && String(encoding).toLowerCase() !== "identity") return false;
    const cacheControl = String(res.getHeader("Cache-Control") || "");
    if (cacheControl.includes("no-transform")) return false;
    const contentType = String(res.getHeader("Content-Type") || "").split(";")[0].trim();
    if (!contentType || contentType === "text/event-stream") return false;
    return COMPRESSIBLE_TYPE.test(contentType);
}

function appendVary(res, value) {
    const existing = res.getHeader("Vary");
    if (!existing) {
        res.setHeader("Vary", value);
        return;
    }
    const list = String(existing).split(",").map((item) => item.trim().toLowerCase());
    if (!list.includes(value.toLowerCase())) {
        res.setHeader("Vary", `${existing}, ${value}`);
    }
}

export function compressionMiddleware(req, res, next) {
    if (req.method === "HEAD" || req.method === "OPTIONS" || req.headers["x-no-compression"]) {
        return next();
    }
    const accept = String(req.headers["accept-encoding"] || "");
    if (!/\bgzip\b/i.test(accept)) {
        return next();
    }

    appendVary(res, "Accept-Encoding");

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    let mode = "pending"; // "pending" | "passthrough" | "stream"
    let gzip = null;
    let ended = false;

    const toBuffer = (chunk, encoding) => {
        if (chunk == null) return null;
        return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === "string" ? encoding : "utf8");
    };

    const weakenEtag = () => {
        const etag = res.getHeader("ETag");
        if (etag && !String(etag).startsWith("W/")) {
            res.setHeader("ETag", `W/${etag}`);
        }
    };

    let gzipNeedsDrain = false;
    let resNeedsDrain = false;
    const onResDrain = () => {
        if (resNeedsDrain) {
            resNeedsDrain = false;
            gzip?.resume();
        }
    };
    const cleanupStream = () => {
        res.removeListener("drain", onResDrain);
        gzip?.destroy();
    };

    const startStream = () => {
        mode = "stream";
        res.removeHeader("Content-Length");
        weakenEtag();
        res.setHeader("Content-Encoding", "gzip");
        gzip = zlib.createGzip(GZIP_OPTIONS);
        res.on("drain", onResDrain);
        gzip.on("data", (compressedChunk) => {
            if (!origWrite(compressedChunk)) {
                resNeedsDrain = true;
                gzip.pause();
            }
        });
        gzip.on("drain", () => {
            if (!gzipNeedsDrain) return;
            gzipNeedsDrain = false;
            if (!resNeedsDrain && !ended) res.emit("drain");
        });
        gzip.on("end", () => {
            if (ended) return;
            ended = true;
            res.removeListener("drain", onResDrain);
            origEnd();
        });
        gzip.on("error", () => {
            gzip.destroy();
            if (ended) return;
            ended = true;
            res.removeListener("drain", onResDrain);
            origEnd();
        });
        res.once("close", cleanupStream);
    };

    res.write = function (chunk, encoding, callback) {
        if (typeof encoding === "function") {
            callback = encoding;
            encoding = undefined;
        }
        if (mode === "pending") {
            const declaredLength = Number(res.getHeader("Content-Length"));
            const skipSmall = Number.isFinite(declaredLength) && declaredLength > 0 && declaredLength < MIN_BYTES;
            if (res.headersSent || res.statusCode === 204 || res.statusCode === 206 || res.statusCode === 304 || skipSmall || !isCompressible(res)) {
                mode = "passthrough";
            } else {
                startStream();
            }
        }
        if (mode === "stream") {
            const ok = gzip.write(chunk, encoding, callback);
            if (!ok) gzipNeedsDrain = true;
            return ok && !resNeedsDrain;
        }
        return origWrite(chunk, encoding, callback);
    };

    res.end = function (chunk, encoding, callback) {
        if (typeof chunk === "function") {
            callback = chunk;
            chunk = undefined;
            encoding = undefined;
        } else if (typeof encoding === "function") {
            callback = encoding;
            encoding = undefined;
        }

        if (mode === "stream") {
            if (ended) return res;
            if (callback) res.once("finish", callback);
            if (chunk != null) gzip.end(chunk, encoding);
            else gzip.end();
            return res;
        }

        if (mode === "pending") {
            const buf = toBuffer(chunk, encoding);
            const shouldCompress = Boolean(
                buf &&
                buf.length >= MIN_BYTES &&
                !res.headersSent &&
                res.statusCode !== 204 &&
                res.statusCode !== 206 &&
                res.statusCode !== 304 &&
                isCompressible(res)
            );
            if (shouldCompress) {
                mode = "compressed";
                zlib.gzip(buf, GZIP_OPTIONS, (err, compressed) => {
                    if (err || res.destroyed) {
                        if (!res.destroyed) origEnd(buf, callback);
                        return;
                    }
                    res.removeHeader("Content-Length");
                    weakenEtag();
                    res.setHeader("Content-Encoding", "gzip");
                    res.setHeader("Content-Length", String(compressed.length));
                    origEnd(compressed, callback);
                });
                return res;
            }
            mode = "passthrough";
        }

        return origEnd(chunk, encoding, callback);
    };

    return next();
}
