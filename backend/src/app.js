import fs from "fs";
import { fileURLToPath } from "url";
import express from "express";
import cors from "cors";
import path from "path";
import connectToDB from "./config/db.js";
import authRouter from "./routes/auth.routes.js";
import userRouter from "./routes/user.routes.js";
import creditRouter from "./routes/credit.routes.js";
import campaignRouter from "./routes/campaign.routes.js";
import templateRouter from "./routes/template.routes.js";
import groupRouter from "./routes/group.routes.js";
import contactRouter from "./routes/contact.routes.js";
import dashboardRouter from "./routes/dashboard.routes.js";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import helmet from "helmet";
import notificationRouter from "./routes/notification.routes.js";
import searchRouter from "./routes/search.routes.js";
import enterpriseRouter from "./routes/enterprise.routes.js";
import healthRouter from "./routes/health.routes.js";
import brandingRouter from "./routes/branding.routes.js";
import supportRouter from "./routes/support.routes.js";
import settingsRouter from "./routes/settings.routes.js";
import creditReconciliationRouter from "./routes/credit-reconciliation.routes.js";
import { auditRequestContext } from "./services/audit.service.js";
import { uploadsStatic } from "./middlewares/uploads-static.middleware.js";
import { isTrustedOrigin, protectBrowserRequest } from "./middlewares/browser-request.middleware.js";
import reviewPinRouter from "./routes/reviewPin.routes.js";
import numberFilteringRouter from "./routes/number-filtering.routes.js";
import redisClient from "./config/redis.js";
import { setRateLimitRedisClient } from "./middlewares/rate-limit.middleware.js";
import { compressionMiddleware, createHtmlCacheResponder, createStaticGzipCache } from "./middlewares/compression.middleware.js";
import { apiNotFoundHandler, BULK_JSON_LIMIT, DEFAULT_JSON_LIMIT, errorHandler } from "./middlewares/error-handler.middleware.js";

setRateLimitRedisClient(redisClient);

const app = express();
if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY.split(",").map((entry) => entry.trim()).filter(Boolean));

// Do not serve requests or start workers until the refund index is ready.
await connectToDB();

app.use(cors({
    origin: (origin, callback) => callback(null, isTrustedOrigin(origin)),
    credentials: true,
}));
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));
app.use(auditRequestContext);
const bulkJsonParser = express.json({ limit: BULK_JSON_LIMIT });
app.use("/api/campaigns", bulkJsonParser);
app.use("/api/number-filtering", bulkJsonParser);
app.use("/api/contacts", bulkJsonParser);
app.use(express.json({ limit: DEFAULT_JSON_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: DEFAULT_JSON_LIMIT }));
app.use(cookieParser());
app.use(compressionMiddleware);
app.use("/api", morgan(process.env.NODE_ENV === "production" ? "tiny" : "dev"));
app.use("/api", protectBrowserRequest);

app.use("/uploads", uploadsStatic(path.join(process.cwd(), "uploads")));

app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/credits", creditRouter);
app.use("/api/credit-reconciliation", creditReconciliationRouter);
app.use("/api/campaigns", campaignRouter);
app.use("/api/number-filtering", numberFilteringRouter);
app.use("/api/templates", templateRouter);
app.use("/api/groups", groupRouter);
app.use("/api/contacts", contactRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/notifications", notificationRouter);
app.use("/api/search", searchRouter);
app.use("/api/enterprise", enterpriseRouter);
app.use("/api/branding", brandingRouter);
app.use("/api/support", supportRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/review-pins", reviewPinRouter);

// Public Health & Keep-Alive endpoints (No auth required)
app.use("/health", healthRouter);
app.use("/api/health", healthRouter);


// Resolve frontend production build directory
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const possibleDistPaths = [
    path.resolve(__dirname, "../../frontend/dist"),
    path.resolve(process.cwd(), "frontend/dist"),
    path.resolve(process.cwd(), "../frontend/dist"),
    path.resolve(process.cwd(), "dist"),
];
const frontendDist = possibleDistPaths.find((p) => fs.existsSync(p));

if (frontendDist && fs.existsSync(path.join(frontendDist, "index.html"))) {
    console.log(`[Static Server] Serving frontend SPA from: ${frontendDist}`);
    const sendIndexHtml = createHtmlCacheResponder(path.join(frontendDist, "index.html"));

    // 1. Serve hashed asset chunks from a pre-compressed memory cache with long-term caching; return 404 if missing
    const assetsDir = path.join(frontendDist, "assets");
    if (fs.existsSync(assetsDir)) {
        app.use("/assets", createStaticGzipCache(assetsDir, { cacheControl: "public, max-age=31536000, immutable" }), express.static(assetsDir, {
            maxAge: "1y",
            immutable: true,
            fallthrough: false,
        }));
    }

    // 2. Serve root static files (favicon, logos, etc.)
    app.get("/", sendIndexHtml);
    app.use(express.static(frontendDist, {
        index: false,
        setHeaders: (res, filePath) => {
            if (filePath.endsWith("index.html") || filePath.endsWith("notification-sw.js")) {
                res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
            } else if (/\.(?:webp|png|jpe?g|svg|ico|woff2?)$/i.test(filePath)) {
                res.setHeader("Cache-Control", "public, max-age=86400");
            }
        },
    }));

    // 3. Handle SPA client-side routing: never fallback for missing static assets/chunks
    app.use((req, res, next) => {
        if ((req.method === "GET" || req.method === "HEAD") && !req.path.startsWith("/api") && !req.path.startsWith("/uploads") && !req.path.startsWith("/health") && !req.path.startsWith("/assets")) {
            return sendIndexHtml(req, res);
        }
        next();
    });
} else {
    console.warn("[Static Server] No frontend build found. Run 'npm run build' inside frontend directory to serve the frontend.");
}

app.use("/api", apiNotFoundHandler);
app.use(errorHandler);

export default app;
