import { CAMPAIGN_OUTSIDE_SENDING_HOURS, CAMPAIGN_SENDING_TIME_ZONE, validateOperatingWindow } from "../../../shared/campaignSendingHours.js";
import { DEFAULT_PLATFORM_SETTINGS, getPlatformSettingsDoc } from "./platform-settings.service.js";

const localClock = new Intl.DateTimeFormat("en-GB", {
    timeZone: CAMPAIGN_SENDING_TIME_ZONE,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
});

function minutesSinceMidnight(time) {
    const [hour, minute] = time.split(":").map(Number);
    return hour * 60 + minute;
}

export function parseFutureCampaignTime(value, now) {
    const date = typeof value === "string" || value instanceof Date ? new Date(value) : null;
    if (!(date > now)) {
        throw Object.assign(new Error("Choose a valid future date and time for the campaign."), { statusCode: 400 });
    }
    return date;
}

export async function resolveCampaignSendingTime(requestedTime, { session, starting = false } = {}) {
    const settings = await getPlatformSettingsDoc(session);
    const { startTime, endTime } = validateOperatingWindow(settings.startTime, settings.endTime)
        ? DEFAULT_PLATFORM_SETTINGS
        : settings;
    const start = minutesSinceMidnight(startTime);
    const end = minutesSinceMidnight(endTime);
    const clock = localClock.format(requestedTime);
    const minute = minutesSinceMidnight(clock);
    if (minute >= start && minute < end) return requestedTime;

    if (starting || settings.outOfWindowBehavior === "reject") {
        const message = `Campaign sending hours are ${startTime} to ${endTime} IST. Choose a time within that window.`;
        throw Object.assign(new Error(message), {
            statusCode: 409,
            code: CAMPAIGN_OUTSIDE_SENDING_HOURS,
            sendingHours: { startTime, endTime },
        });
    }

    const minutesUntilOpening = start - minute + (minute >= end ? 24 * 60 : 0);
    const seconds = Number(clock.slice(-2));
    return new Date(requestedTime.getTime() + (minutesUntilOpening * 60 - seconds) * 1000 - requestedTime.getUTCMilliseconds());
}
