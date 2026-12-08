import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import express from "express";
import { compressionMiddleware, createHtmlCacheResponder, createStaticGzipCache } from "./compression.middleware.js";

function withServer(setup, run) {
    if (!run) {
        run = setup;
        setup = () => {};
    }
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
    setup(app);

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
        const req = http.get(url, { headers: { "Accept-Encoding": acceptEncoding } }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.setTimeout(3000, () => {
            req.destroy(new Error(`Timed out requesting ${url}`));
        });
        req.on("error", reject);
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

test("compressionMiddleware streams multi-chunk express.static JS and CSS assets without backpressure stalls", async (t) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "compression-static-"));
    t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Exceeds both zlib's 16 KB buffer and fs.createReadStream's 64 KB highWaterMark.
    const bigBundle = Array.from({ length: 12000 }, (_, i) => `export const sym_${i} = "${i}_payload";\n`).join("");
    await fs.writeFile(path.join(tmpDir, "bundle.js"), bigBundle, "utf8");

    await withServer(
        (app) => app.use("/assets", express.static(tmpDir, { maxAge: "1y", immutable: true })),
        async (base) => {
            const res = await requestRaw(`${base}/assets/bundle.js`);
            assert.equal(res.status, 200);
            assert.equal(res.headers["content-encoding"], "gzip");
            assert.equal(zlib.gunzipSync(res.body).toString("utf8"), bigBundle);
        }
    );
});

test("createStaticGzipCache and createHtmlCacheResponder serve pre-gzipped assets and handle 304 ETag hits", async (t) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "static-cache-"));
    t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const js = Array.from({ length: 500 }, (_, i) => `window.__k${i}=${i};`).join("");
    const html = `<!doctype html><html><script src="/assets/app-123.js"></script><body>${"<p>ok</p>".repeat(300)}</body></html>`;
    await fs.writeFile(path.join(tmpDir, "app-123.js"), js, "utf8");
    const htmlPath = path.join(tmpDir, "index.html");
    await fs.writeFile(htmlPath, html, "utf8");

    const sendHtml = createHtmlCacheResponder(htmlPath);
    await withServer(
        (app) => {
            app.use("/assets", createStaticGzipCache(tmpDir), express.static(tmpDir));
            app.get("/", sendHtml);
        },
        async (base) => {
            const assetRes = await requestRaw(`${base}/assets/app-123.js`);
            assert.equal(assetRes.status, 200);
            assert.equal(assetRes.headers["content-encoding"], "gzip");
            assert.match(String(assetRes.headers["cache-control"]), /immutable/);
            assert.equal(zlib.gunzipSync(assetRes.body).toString("utf8"), js);

            const notModified = await new Promise((resolve, reject) => {
                http.get(`${base}/assets/app-123.js`, { headers: { "Accept-Encoding": "gzip", "If-None-Match": assetRes.headers.etag } }, (res) => {
                    res.resume();
                    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
                }).on("error", reject);
            });
            assert.equal(notModified.status, 304);

            const pageRes = await requestRaw(`${base}/`);
            assert.equal(pageRes.status, 200);
            assert.equal(pageRes.headers["content-encoding"], "gzip");
            assert.equal(pageRes.headers["cache-control"], "no-cache, no-store, must-revalidate");
            assert.equal(zlib.gunzipSync(pageRes.body).toString("utf8"), html);

            const updatedHtml = html.replace("app-123.js", "app-456.js");
            const updatePath = path.join(tmpDir, "next-index.html");
            const originalStat = await fs.stat(htmlPath);
            await fs.writeFile(updatePath, updatedHtml, "utf8");
            await fs.utimes(updatePath, originalStat.atime, originalStat.mtime);
            await fs.rename(updatePath, htmlPath);

            const updatedPage = await requestRaw(`${base}/`);
            assert.equal(updatedPage.status, 200);
            assert.equal(updatedPage.headers["cache-control"], "no-cache, no-store, must-revalidate");
            assert.equal(zlib.gunzipSync(updatedPage.body).toString("utf8"), updatedHtml);
        }
    );
});
