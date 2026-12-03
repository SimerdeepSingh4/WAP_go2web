import { reportArchiveStorageConfigured } from "../services/report-archive-storage.js";
import { archiveOldReportRows } from "../services/report-maintenance.service.js";

let timer;
let running;

export function startReportArchiveWorker() {
    if (timer || process.env.REPORT_ARCHIVE_ENABLED !== "true" || !reportArchiveStorageConfigured()) return;
    const run = () => {
        if (running) return;
        running = archiveOldReportRows()
            .catch(error => console.error("Report archive sweep failed:", error.code || error.name))
            .finally(() => { running = null; });
    };
    timer = setInterval(run, 60 * 60 * 1000);
    timer.unref();
    run();
}

export async function closeReportArchiveWorker() {
    clearInterval(timer);
    timer = undefined;
    await running;
}
