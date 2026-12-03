import mongoose from "mongoose";
import config from "../src/config/config.js";
import { cleanOrphanCampaignReportChunks } from "../src/services/report-maintenance.service.js";

const args = process.argv.slice(2);
if (args.some(arg => arg !== "--apply")) throw new Error("Usage: clean-orphan-campaign-chunks.js [--apply]");

try {
    await mongoose.connect(config.MONGO_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10_000 });
    console.log(JSON.stringify(await cleanOrphanCampaignReportChunks({ apply: args.includes("--apply") })));
} catch (error) {
    console.error("Campaign report cleanup failed:", error.code || error.name);
    process.exitCode = 1;
} finally {
    await mongoose.disconnect();
}
