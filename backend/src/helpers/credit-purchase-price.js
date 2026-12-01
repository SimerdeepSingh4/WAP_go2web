import { purchaseRateParts } from "../../../shared/campaignCreditPricing.js";

const MAX_PAISE = BigInt(Number.MAX_SAFE_INTEGER);

export const isPurchaseRate = rate => Boolean(purchaseRateParts(rate));

// Decimal128 holds the quoted INR rate. Round only the final order total.
export function purchaseTotalPaisa(quantity, rate) {
    const parts = purchaseRateParts(rate);
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || !parts) throw new RangeError("A positive whole credit quantity and INR rate are required.");
    const { coefficient, scale } = parts;
    const scaled = coefficient * BigInt(quantity);
    const factor = 10n ** BigInt(Math.abs(scale));
    const total = scale >= 0 ? scaled * factor : (scaled + factor / 2n) / factor;
    if (total <= 0n || total > MAX_PAISE) throw new RangeError("The purchase total is outside the supported paisa range.");
    return Number(total);
}
