import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import express from "express";
import { compressionMiddleware } from "./compression.middleware.js";

function withServer(run) {
    const app = express();
    app.use(compressionMiddleware);
    app.get("/large-json", (_req, res) => {
        res.json({ rows: Array.from({ length: 200 }, (_, i) => ({ row: i + 1, phone: `9198765432${i % 10}${i % 10}`, status: "delivered" })) });
    });
    app.get("/small-json", (_req, res) => {
        res.json({ ok: true });
    });
    app.get("/binary", (_req, res) => {
        res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.send(Buffer.alloc(4096, 65));
    });
    app.get("/stream-text", (_req, res) => {
        res.type("text/plain");
        res.write("line-".repeat(250));
        res.end("-end");
    });

    const server = app.listen(0, "127.0.0.1");
    return new Promise((resolve, reject) => {
        server.once("listening", async () => {
            const { port } = server.address();
            try { resolve(await run(`http://127.0.0.1:${port}`)); }
            catch (error) { reject(error); }
            finally { server.close(); }
        });
        server.once("error", reject);
    });
}

function requestRaw(url, acceptEncoding = "gzip") {
    return new Promise((resolve, reject) => {
        http.get(url, { headers: { "Accept-Encoding": acceptEncoding } }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }).on("error", reject);
    });
}

test("compressionMiddleware gzips large JSON and streamed text, skips small/binary", async () => {
    await withServer(async (base) => {
        const large = await requestRaw(`${base}/large-json`);
        assert.equal(large.headers["content-encoding"], "gzip");
        assert.match(String(large.headers.vary || ""), /Accept-Encoding/i);
        const json = JSON.parse(zlib.gunzipSync(large.body).toString("utf8"));
        assert.equal(json.rows.length, 200);

        const small = await requestRaw(`${base}/small-json`);
        assert.equal(small.headers["content-encoding"], undefined);
        assert.deepEqual(JSON.parse(small.body.toString("utf8")), { ok: true });

        const binary = await requestRaw(`${base}/binary`);
        assert.equal(binary.headers["content-encoding"], undefined);
        assert.equal(binary.body.length, 4096);

        const streamed = await requestRaw(`${base}/stream-text`);
        assert.equal(streamed.headers["content-encoding"], "gzip");
        assert.equal(zlib.gunzipSync(streamed.body).toString("utf8"), `${"line-".repeat(250)}-end`);
    });
});
