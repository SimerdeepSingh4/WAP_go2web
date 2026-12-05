export const ACCOUNT_EXPIRY_LIMITS = Object.freeze({
    years: 100,
    months: 1200,
    days: 36500,
});

export function isAccountExpiryValue(value, unit) {
    const max = unit === "never" ? ACCOUNT_EXPIRY_LIMITS.days : ACCOUNT_EXPIRY_LIMITS[unit];
    return Number.isSafeInteger(value) && value >= 0 && value <= max;
}
