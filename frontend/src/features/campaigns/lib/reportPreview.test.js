import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE_COLUMNS, maskReportPhoneNumber } from "../../../../../shared/campaignSpreadsheet.js";
import { buildCampaignReportPreview, countMissingFailureReasons, reportCreditPlan, summarizeReportOutcomes } from "./reportPreview.js";
import { normalizeDuplicateRows } from "../../../../../shared/campaignSpreadsheet.js";

test("duplicates refer to the first permanent index, preserving row order and manual notes on repeated saves", () => {
  const entries = [
    { rowNumber: 20, phoneNumber: "+91 9876543210", tabKey: "duplicate", notes: "Checked" },
    { rowNumber: 6, phoneNumber: "919876543210", tabKey: "delivered", status: "delivered", billingAction: "keep" },
  ];
  const result = normalizeDuplicateRows(entries);
  assert.deepEqual(result.map((row) => row.rowNumber), [20, 6]);
  assert.equal(result[0].notes, "Checked\nAlready listed in row 6.");
  assert.equal(result[0].category, "Duplicate number");
  assert.equal(result[1].billingAction, "keep");
  assert.deepEqual(normalizeDuplicateRows(result), result);
  assert.equal(entries[0].notes, "Checked");
});

test("duplicate rows keep Sent and Congestion when reloaded for a report", () => {
  const entries = [
    { rowNumber: 1, phoneNumber: "919876543210", status: "delivered" },
    { rowNumber: 2, phoneNumber: "919876543210", status: "delivered" },
  ];
  assert.equal(normalizeDuplicateRows(entries)[1].status, "failed");
  for (const status of ["sent", "congestion"]) {
    const categorized = normalizeDuplicateRows(entries, { status });
    assert.equal(categorized[1].status, status);
    assert.equal(normalizeDuplicateRows(categorized)[1].status, status);
    assert.equal(categorized[1].billingAction, "refund");
  }
});

test("an approved duplicate move keeps its row, category, status and credit setting in review", () => {
  const phoneNumber = "919876543210";
  const entries = [
    { rowNumber: 1, phoneNumber, tabKey: "delivered", billingAction: "keep", status: "delivered" },
    { rowNumber: 2, phoneNumber, tabKey: "delivered", billingAction: "keep", status: "delivered", duplicateCategoryOverride: true },
    { rowNumber: 3, phoneNumber, tabKey: "delivered", billingAction: "keep", status: "delivered" },
  ];
  const normalized = normalizeDuplicateRows(entries);
  assert.deepEqual(normalizeDuplicateRows(normalized), normalized);
  assert.equal(normalized[1].notes, "Already listed in row 1.");

  for (const category of [undefined, "CAMPAIGN"]) {
    const review = buildCampaignReportPreview({ category, recipientEntries: normalized });
    const rows = review.publishedSpreadsheet.rows;
    assert.deepEqual(rows.map((row) => row.rowNumber), [1, 2, 3]);
    assert.deepEqual(rows.map((row) => [row.tabKey, row.status, row.billingAction]), [
      ["delivered", "delivered", "keep"],
      ["delivered", "delivered", "keep"],
      ["duplicate", "failed", "refund"],
    ]);
  }
});

test("review groups changed delivery, credit and reason outcomes by permanent row number", () => {
  const campaign = {
    category: "CAMPAIGN",
    recipientCategoryReasons: { wrong: { failed: "Customer opted out" } },
    recipientEntries: [
      { rowNumber: 1, tabKey: "wrong", status: "sent", category: "Wrong Numbers", billingAction: "keep" },
      { rowNumber: 2, tabKey: "wrong", status: "sent", category: "Wrong Numbers", billingAction: "keep" },
      { rowNumber: 3, tabKey: "wrong", status: "failed", category: "Wrong Numbers", billingAction: "refund" },
      { rowNumber: 4, status: "delivered", billingAction: "keep" },
    ],
  };
  const { rows } = buildCampaignReportPreview(campaign).publishedSpreadsheet;
  const previouslyPublished = campaign.recipientEntries.map((row) => row.rowNumber <= 2 ? { ...row, status: "failed", billingAction: "refund" } : row);
  assert.deepEqual(summarizeReportOutcomes(rows, previouslyPublished), [
    { count: 2, status: "Sent", credit: "Charged", reason: "" },
    { count: 1, status: "Failed", credit: "Refunded", reason: "Customer opted out" },
  ]);
});

test("review warns for failed rows with blank reasons, even if they have a category name or another note", () => {
  const { rows } = buildCampaignReportPreview({
    category: "CAMPAIGN",
    recipientCategoryReasons: { wrong: { failed: "", sent: "" }, custom_1: { failed: "Blocked by the recipient" } },
    recipientEntries: [
      { rowNumber: 1, tabKey: "wrong", category: "Wrong Numbers", status: "failed", notes: "Already listed in row 2." },
      { rowNumber: 2, tabKey: "wrong", category: "Wrong Numbers", status: "sent" },
      { rowNumber: 3, tabKey: "custom_1", status: "failed" },
      { rowNumber: 4, category: "Not on WhatsApp", status: "failed" },
    ],
  }).publishedSpreadsheet;
  assert.equal(countMissingFailureReasons(rows), 1);
});

test("review uses saved campaign rows, names, formulas and notes instead of an older publication", () => {
  const campaign = {
    creditsDeducted: 10, rateSnapshot: 2, draftReportNotes: "New report note",
    publishedSpreadsheet: { rows: [{ rowNumber: 1 }], notes: "Old note" },
    spreadsheetColumns: [...BASE_COLUMNS, { id: "length", label: "Digits", letter: "F", formula: "=LEN(A{row})" }],
    recipientEntries: [
      { rowNumber: 8, phoneNumber: "919876543210", status: "delivered", category: "Custom delivered name", billingAction: "keep" },
      { rowNumber: 20, phoneNumber: "919876543211", status: "failed", category: "Wrong", billingAction: "refund" },
    ],
  };
  const sheet = buildCampaignReportPreview(campaign).publishedSpreadsheet;
  assert.deepEqual(sheet.rows.map((row) => row.rowNumber), [8, 20]);
  assert.equal(sheet.rows[0].values.category, "Custom delivered name");
  assert.equal(sheet.rows[0].values.length, 12);
  assert.equal(sheet.notes, "New report note");
  assert.equal(sheet.summary.delivered, 1);
  assert.equal(sheet.summary.creditsRefunded, 2);
  assert.equal(campaign.publishedSpreadsheet.notes, "Old note");
});

test("preview caps refunds like publication and preserves an explicitly cleared note", () => {
  const sheet = buildCampaignReportPreview({
    creditsDeducted: 1, rateSnapshot: 2, draftReportNotes: "",
    campaignSummary: { adminNotes: "Previous note" },
    recipientEntries: [{ rowNumber: 4, phoneNumber: "919876543210", billingAction: "refund" }],
  }).publishedSpreadsheet;
  assert.equal(sheet.summary.creditsRefunded, 1);
  assert.equal(sheet.notes, "");
});

test("review keeps the report credit split visible for both exempt and billed campaigns", () => {
  const recipientEntries = Array.from({ length: 36 }, (_, index) => ({
    rowNumber: index + 1,
    phoneNumber: String(919876543200 + index),
    status: index < 4 ? "delivered" : "failed",
    billingAction: index < 4 ? "keep" : "refund",
  }));
  const campaign = { category: "CAMPAIGN", recipientEntries };
  const exempt = buildCampaignReportPreview({ ...campaign, creditsDeducted: 0, userId: { role: "Super Admin" } }).publishedSpreadsheet.summary;
  assert.deepEqual(exempt.creditPlan, { chargedAmount: 4, refundAmount: 32, refundCount: 32 });
  assert.equal(exempt.creditsCharged, 0);
  assert.equal(exempt.creditsRefunded, 0);

  const billed = buildCampaignReportPreview({ ...campaign, creditsDeducted: 36 }).publishedSpreadsheet.summary;
  assert.deepEqual(billed.creditPlan, exempt.creditPlan);
  assert.equal(billed.creditsCharged, 36);
  assert.equal(billed.creditsRefunded, 32);
});

test("formula errors block preview and publication", () => {
  assert.throws(() => buildCampaignReportPreview({
    spreadsheetColumns: [...BASE_COLUMNS, { id: "broken", label: "Broken", letter: "F", formula: "=1/0" }],
    recipientEntries: [{ rowNumber: 8, phoneNumber: "919876543210" }],
  }), /Fix formula errors/);
});

test("a button campaign preview rounds up the retained charge using the original prices", () => {
  const summary = buildCampaignReportPreview({
    category: "CAMPAIGN",
    creditsDeducted: 134,
    campaignCreditCharge: { submittedRowCount: 100, buttonPricing: { regularRateInr: "0.60", buttonRatePaisa: 80 } },
    recipientEntries: Array.from({ length: 100 }, (_, index) => ({
      rowNumber: index + 1,
      phoneNumber: String(919876543200 + index),
      billingAction: index < 26 ? "refund" : "keep",
    })),
  }).publishedSpreadsheet.summary;
  assert.equal(summary.creditsRefunded, 35);
  assert.deepEqual(summary.creditPlan, {
    refundCount: 26,
    refundAmount: 35,
    chargedAmount: 99,
    buttonBreakdown: {
      charged: { base: 74, button: 25 },
      refund: { base: 26, button: 9 },
    },
  });
});

test("button credit captions use the rounded surcharge on the original billed rows", () => {
  const campaign = {
    category: "CAMPAIGN",
    creditsDeducted: 2580,
    campaignCreditCharge: { submittedRowCount: 2322, buttonPricing: { regularRateInr: "0.90", buttonRatePaisa: 100 } },
  };
  const entries = Array.from({ length: 2323 }, (_, index) => ({ billingAction: index < 107 ? "refund" : "keep" }));
  const plan = reportCreditPlan(campaign, entries);

  assert.equal(plan.chargedAmount, 2462);
  assert.equal(plan.refundAmount, 118);
  assert.deepEqual(plan.buttonBreakdown, {
    charged: { base: 2215, button: 247 },
    refund: { base: 107, button: 11 },
  });
});

test("report previews show full numbers by default and keep saved or legacy masking", () => {
  assert.equal(maskReportPhoneNumber("9876543210"), "98XXXXXX10");
  assert.equal(maskReportPhoneNumber("919876543210"), "9198XXXXXX10");
  assert.equal(maskReportPhoneNumber("+91 9876543210"), "+91 98XXXXXX10");
  assert.equal(maskReportPhoneNumber("9112345678"), "91XXXXXX78");
  assert.equal(maskReportPhoneNumber("447911123456"), "44XXXXXXXX56");
  const campaign = {
    recipientEntries: [
      { rowNumber: 1, phoneNumber: "9876543210", status: "delivered", category: "Delivered", billingAction: "keep" },
      { rowNumber: 2, phoneNumber: "919876543210", status: "delivered", category: "Delivered", billingAction: "keep" },
    ],
  };
  const unmasked = buildCampaignReportPreview(campaign).publishedSpreadsheet;
  assert.equal(unmasked.rows[0].phoneNumber, "9876543210");
  assert.equal(unmasked.rows[0].values.phoneNumber, "9876543210");
  assert.equal(unmasked.rows[1].phoneNumber, "919876543210");

  const legacyCampaign = { ...campaign, publishedSpreadsheet: { publishedAt: new Date("2026-12-01") } };
  for (const maskedCampaign of [{ ...campaign, maskReportNumbers: true }, legacyCampaign]) {
    const masked = buildCampaignReportPreview(maskedCampaign).publishedSpreadsheet;
    assert.equal(masked.rows[0].phoneNumber, "98XXXXXX10");
    assert.equal(masked.rows[0].values.phoneNumber, "98XXXXXX10");
    assert.equal(masked.rows[1].phoneNumber, "9198XXXXXX10");
    assert.equal(masked.rows[1].values.phoneNumber, "9198XXXXXX10");
  }
  assert.deepEqual(buildCampaignReportPreview({ ...legacyCampaign, maskReportNumbers: false }).publishedSpreadsheet.rows, unmasked.rows);
});

test("reportPreview and duplicate normalization support independent message status and billing rules", () => {
  const sheet = buildCampaignReportPreview({
    creditsDeducted: 10,
    rateSnapshot: 2,
    recipientEntries: [
      { rowNumber: 1, phoneNumber: "9876543210", status: "failed", category: "Wrong number", billingAction: "keep" },
      { rowNumber: 2, phoneNumber: "919876543210", status: "delivered", category: "Delivered free", billingAction: "refund" },
    ],
  }).publishedSpreadsheet;
  assert.equal(sheet.summary.delivered, 1);
  assert.equal(sheet.summary.failed, 1);
  assert.equal(sheet.summary.creditsRefunded, 2);
  assert.equal(sheet.rows[0].status, "failed");
  assert.equal(sheet.rows[0].billingAction, "keep");
  assert.equal(sheet.rows[1].status, "delivered");
  assert.equal(sheet.rows[1].billingAction, "refund");

  const normalized = normalizeDuplicateRows(
    [
      { rowNumber: 1, phoneNumber: "9876543210", tabKey: "delivered", status: "delivered", billingAction: "keep" },
      { rowNumber: 2, phoneNumber: "9876543210", tabKey: "duplicate", status: "delivered", billingAction: "keep" },
    ],
    { status: "delivered", billingAction: "keep" }
  );
  assert.equal(normalized[1].status, "delivered");
  assert.equal(normalized[1].billingAction, "keep");
});
