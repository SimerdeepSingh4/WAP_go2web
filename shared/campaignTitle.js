export function formatDefaultCampaignTitle(creatorName, campaignNumber = 1) {
    const base = String(creatorName || "").trim() || "Campaign";
    const parsed = Math.floor(Number(campaignNumber));
    const seq = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
    return `${base}${String(seq).padStart(2, "0")}`;
}

export function extractCampaignTitleNumber(creatorName, title) {
    const base = String(creatorName || "").trim();
    const text = String(title || "").trim();
    if (!base || !text) return 0;
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = text.match(new RegExp(`^${escaped}(\\d+)$`, "i"));
    if (!match) return 0;
    const seq = Number(match[1]);
    return Number.isSafeInteger(seq) && seq >= 1 && seq < 1_000_000 ? seq : 0;
}
