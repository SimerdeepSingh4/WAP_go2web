import { NO_REPORT_REASON, buildPublishedSheet, formatReportCreditStatus, formatReportDeliveryStatus, formatReportReason, maskSheetPhoneNumbers, normalizeCampaignReportDuplicates, shouldMaskReportNumbers } from "../../../../../shared/campaignSpreadsheet.js";
import { failureReportSheet } from "../../../../../shared/campaignFailure.js";
import { campaignCreditsForRefunds } from "../../../../../shared/campaignCreditPricing.js";

export function reportCreditPlan(campaign, entries) {
  const categorized = campaign.category === "CAMPAIGN" || Boolean(campaign.campaignCreditCharge);
  const rate = categorized ? 1 : campaign.rateSnapshot || (campaign.userId?.ratePerMsg > 0 ? campaign.userId.ratePerMsg : 12);
  const refundCount = entries.filter((row) => row.billingAction === "refund").length;
  const charge = campaign.campaignCreditCharge;
  if (charge?.buttonPricing) {
    const refundBase = Math.min(refundCount, charge.submittedRowCount);
    const chargedBase = charge.submittedRowCount - refundBase;
    const refundAmount = campaignCreditsForRefunds(charge, refundBase);
    const chargedAmount = campaign.creditsDeducted - refundAmount;
    return {
      refundCount,
      refundAmount,
      chargedAmount,
      buttonBreakdown: {
        charged: { base: chargedBase, button: chargedAmount - chargedBase },
        refund: { base: refundBase, button: refundAmount - refundBase },
      },
    };
  }
  return {
    refundCount,
    refundAmount: Math.round(refundCount * rate * 100) / 100,
    chargedAmount: Math.round((entries.length - refundCount) * rate * 100) / 100,
  };
}

// Use the same evaluator and saved rows as publication, never the older snapshot.
export function buildCampaignReportPreview(campaign) {
  const maskNumbers = shouldMaskReportNumbers(campaign);
  if (campaign.status === "failed") {
    const failedSheet = failureReportSheet(campaign, campaign.draftReportNotes || campaign.publishedSpreadsheet?.notes || "");
    return { ...campaign, publishedSpreadsheet: maskNumbers ? maskSheetPhoneNumbers(failedSheet) : failedSheet };
  }
  const categorized = campaign.category === "CAMPAIGN" || Boolean(campaign.campaignCreditCharge);
  const storedEntries = campaign.recipientEntries || [];
  const entries = categorized ? storedEntries : normalizeCampaignReportDuplicates(storedEntries, campaign);
  const rawSheet = buildPublishedSheet(entries, campaign.spreadsheetColumns, campaign.recipientCategoryReasons);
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

export function summarizeReportOutcomes(rows, publishedRows) {
  const outcomeForRow = (row) => {
    const status = formatReportDeliveryStatus(row.values?.status || row.status || "queued");
    const credit = formatReportCreditStatus(row.values?.billingAction || row.billingAction || "keep");
    const reason = formatReportReason(row.values?.category, row);
    return { status, credit, reason: reason === NO_REPORT_REASON ? "" : reason };
  };
  const previous = new Map(publishedRows?.map((row) => [row.rowNumber, JSON.stringify(outcomeForRow(row))]));
  const groups = new Map();
  for (const row of rows) {
    const outcome = outcomeForRow(row);
    const key = JSON.stringify(outcome);
    if (previous.get(row.rowNumber) === key) continue;
    if (!groups.has(key)) groups.set(key, { ...outcome, count: 0 });
    groups.get(key).count++;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

export function countMissingFailureReasons(rows) {
  return rows.filter((row) => (
    formatReportDeliveryStatus(row.values?.status || row.status) === "Failed"
    && formatReportReason(row.values?.category, row) === NO_REPORT_REASON
  )).length;
}
