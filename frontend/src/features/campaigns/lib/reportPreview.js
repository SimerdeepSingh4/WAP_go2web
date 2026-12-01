import { buildPublishedSheet, maskSheetPhoneNumbers, normalizeDuplicateRows } from "../../../../../shared/campaignSpreadsheet.js";
import { failureReportSheet } from "../../../../../shared/campaignFailure.js";
import { campaignCreditsForRefunds } from "../../../../../shared/campaignCreditPricing.js";

export function reportCreditPlan(campaign, entries) {
  const categorized = campaign.category === "CAMPAIGN" || Boolean(campaign.campaignCreditCharge);
  const rate = categorized ? 1 : campaign.rateSnapshot || (campaign.userId?.ratePerMsg > 0 ? campaign.userId.ratePerMsg : 12);
  const refundCount = entries.filter((row) => row.billingAction === "refund").length;
  const charge = campaign.campaignCreditCharge;
  if (charge?.buttonPricing) {
    const refundAmount = campaignCreditsForRefunds(charge, Math.min(refundCount, charge.submittedRowCount));
    return { refundCount, refundAmount, chargedAmount: campaign.creditsDeducted - refundAmount };
  }
  return {
    refundCount,
    refundAmount: Math.round(refundCount * rate * 100) / 100,
    chargedAmount: Math.round((entries.length - refundCount) * rate * 100) / 100,
  };
}

// Use the same evaluator and saved rows as publication, never the older snapshot.
export function buildCampaignReportPreview(campaign) {
  const maskNumbers = campaign.maskReportNumbers !== false;
  if (campaign.status === "failed") {
    const failedSheet = failureReportSheet(campaign, campaign.draftReportNotes || campaign.publishedSpreadsheet?.notes || "");
    return { ...campaign, publishedSpreadsheet: maskNumbers ? maskSheetPhoneNumbers(failedSheet) : failedSheet };
  }
  const categorized = campaign.category === "CAMPAIGN" || Boolean(campaign.campaignCreditCharge);
  const entries = categorized ? campaign.recipientEntries || [] : normalizeDuplicateRows(campaign.recipientEntries || []);
  const rawSheet = buildPublishedSheet(entries, campaign.spreadsheetColumns);
  const sheet = maskNumbers ? maskSheetPhoneNumbers(rawSheet) : rawSheet;
  const creditPlan = reportCreditPlan(campaign, entries);
  const creditsCharged = campaign.creditsDeducted || 0;
  const creditsRefunded = campaign.userId?.role === "Super Admin"
    ? campaign.campaignSummary?.creditsRefunded || 0
    : Math.min(creditPlan.refundAmount, creditsCharged);
  return {
    ...campaign,
    publishedSpreadsheet: {
      ...sheet,
      notes: campaign.draftReportNotes ?? campaign.campaignSummary?.adminNotes ?? "",
      summary: {
        total: entries.length,
        delivered: entries.filter((row) => ["delivered", "read"].includes(row.status)).length,
        failed: entries.filter((row) => row.status === "failed").length,
        refunded: creditPlan.refundCount,
        creditPlan,
        creditsRefunded,
        creditsCharged,
      },
    },
  };
}
