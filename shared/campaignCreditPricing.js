export function purchaseRateParts(rate) {
  const match = /^(\d+)(?:\.(\d+))?(?:E([+-]?\d+))?$/i.exec(String(rate));
  if (!match) return null;
  const [, whole, fraction = "", exponent = "0"] = match;
  const scale = Number(exponent) - fraction.length + 2;
  const coefficient = BigInt(whole + fraction);
  return coefficient > 0n && Math.abs(scale) <= 6200 ? { coefficient, scale } : null;
}

export const isButtonRatePaisa = (value) => Number.isSafeInteger(value) && value > 0;

export const hasCampaignButtonAccess = (account) => account?.featureAccess?.campaignLink === true || account?.featureAccess?.campaignNumber === true;

export function campaignCreditsForRows(rows, buttonPricing) {
  if (!Number.isSafeInteger(rows) || rows < 0) throw new RangeError("Use a whole recipient count.");
  if (!buttonPricing) return rows;

  const { regularRateInr, buttonRatePaisa } = buttonPricing;
  const rate = purchaseRateParts(regularRateInr);
  if (!rate || !isButtonRatePaisa(buttonRatePaisa)) throw new RangeError("A regular credit rate and a button campaign rate must be configured before you can submit with buttons.");
  const factor = 10n ** BigInt(Math.abs(rate.scale));
  const regular = rate.scale >= 0 ? rate.coefficient * factor : rate.coefficient;
  const button = BigInt(buttonRatePaisa) * (rate.scale < 0 ? factor : 1n);
  if (button <= regular) throw new RangeError("The button campaign rate must be higher than your regular Campaign Credit rate.");

  const premium = BigInt(rows) * (button - regular);
  const total = BigInt(rows) + (premium + regular - 1n) / regular;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("The campaign requires more credits than the wallet supports.");
  return Number(total);
}

export function campaignCreditsForRefunds(charge, refundedRows) {
  if (!charge?.buttonPricing) return refundedRows;
  const { submittedRowCount, buttonPricing } = charge;
  return campaignCreditsForRows(submittedRowCount, buttonPricing) - campaignCreditsForRows(submittedRowCount - refundedRows, buttonPricing);
}
