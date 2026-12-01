import zlib from "node:zlib";

const COMPRESSIBLE_TYPE = /^(?:text\/|application\/(?:json|javascript|x-javascript|ecmascript|xml|wasm)|image\/svg\+xml)|[+](?:json|xml)\b/i;
const GZIP_OPTIONS = { level: zlib.constants.Z_DEFAULT_COMPRESSION > 0 ? 4 : 4 };
const MIN_BYTES = 1024;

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

    const startStream = () => {
        mode = "stream";
        res.removeHeader("Content-Length");
        res.setHeader("Content-Encoding", "gzip");
        gzip = zlib.createGzip(GZIP_OPTIONS);
        gzip.on("data", (compressedChunk) => origWrite(compressedChunk));
        gzip.on("end", () => {
            ended = true;
            origEnd();
        });
        res.once("close", () => gzip?.destroy());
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
            return gzip.write(chunk, encoding, callback);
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
            if (chunk != null) gzip.write(chunk, encoding);
            if (callback) res.once("finish", callback);
            gzip.end();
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
