export const CAMPAIGN_SENDING_TIME_ZONE = "Asia/Kolkata";
export const CAMPAIGN_OUTSIDE_SENDING_HOURS = "CAMPAIGN_OUTSIDE_SENDING_HOURS";

export function validateOperatingWindow(start, end) {
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (typeof start !== "string" || typeof end !== "string" || !time.test(start) || !time.test(end)) {
        return "Select a valid start and end time.";
    }
    if (end <= start) return "End time must be after start time within the same day.";
    return "";
}
