import test from "node:test";
import assert from "node:assert/strict";
import {
  BASE_COLUMNS,
  normalizeColumns,
  createSheetEvaluator,
  buildPublishedSheet,
  buildFormattedReportTable,
  normalizeCampaignReportDuplicates,
  normalizeReportCategoryReasons,
  reportCategoryRoles,
  reportCategoryTitles,
  reportRowStatus,
  formatReportCellValue,
} from "./campaignSpreadsheet.js";

test("report cells and status filters agree when a saved outcome has a missing or queued copy", () => {
  for (const row of [
    { status: "congestion", values: {} },
    { values: { status: "congestion" } },
    { status: "queued", values: { status: "congestion" } },
    { status: "congestion", values: { status: "queued" } },
  ]) {
    assert.equal(reportRowStatus(row), "congestion");
    assert.equal(formatReportCellValue({ field: "status" }, row.values.status, row), "Congestion");
  }
  assert.equal(reportRowStatus({ status: "queued" }), "queued");
});

const columns = (formula) => normalizeColumns([...BASE_COLUMNS, { id: "result", label: "Result", letter: "F", formula }]);
const rows = [
  { rowNumber: 125, phoneNumber: "001234567890", status: "delivered", category: "Delivered", billingAction: "keep", cells: {} },
  { rowNumber: 830, phoneNumber: "001234567890", status: "failed", category: "Wrong", billingAction: "refund", cells: {} },
];
const result = (formula, data = rows) => {
  const cols = columns(formula);
  const engine = createSheetEvaluator(data, cols);
  return data.map((row) => engine.get(row, cols[5]));
};

test("named categories control the built-in roles without changing saved category IDs", () => {
  const renamed = { recipientCategoryLabels: {
    delivered: "Under review", duplicate: "Provider rejected", wrong: "Needs check", non_whatsapp: "Carrier rejected",
  } };
  assert.deepEqual(reportCategoryRoles([], renamed.recipientCategoryLabels), {});
  const entries = [
    { rowNumber: 1, phoneNumber: "919876543210", tabKey: "delivered", status: "delivered", billingAction: "keep" },
    { rowNumber: 2, phoneNumber: "919876543210", tabKey: "duplicate", status: "sent", billingAction: "keep" },
  ];
  const normalized = normalizeCampaignReportDuplicates(entries, renamed);
  assert.equal(normalized[1].tabKey, "duplicate");
  assert.equal(normalized[1].status, "sent");
  assert.equal(normalized[1].billingAction, "keep");
  assert.equal(normalized[1].isDuplicate, true);

  const roles = [{ key: "custom_repeat", label: "  DUPLICATE  " }, { key: "custom_success", label: "Delivered" }];
  assert.equal(reportCategoryRoles(roles, renamed.recipientCategoryLabels).delivered.key, "custom_success");
  const custom = normalizeCampaignReportDuplicates(entries, { ...renamed, customRecipientTabs: roles });
  assert.equal(custom[0].tabKey, "delivered");
  assert.equal(custom[1].tabKey, "custom_repeat");
  assert.equal(custom[1].billingAction, "refund");
});

test("formulas use permanent All indexes across filtering, row moves, and column reordering", () => {
  const cols = columns('=IF(D{row}="refund",0,LEN(A{row}))');
  const moved = [...rows].reverse();
  const reordered = [cols[5], ...cols.slice(0, 5).reverse()];
  const engine = createSheetEvaluator(moved, reordered);
  assert.equal(engine.get(moved[0], cols[5]), 0);
  assert.equal(engine.get(moved[1], cols[5]), 12);
  assert.equal(engine.get(moved[1], cols[0]), "001234567890");
  assert.deepEqual(rows.map((row) => row.rowNumber), [125, 830]);
});

test("campaign formula actions and summary functions calculate correctly", () => {
  assert.deepEqual(result("=COUNTIF(A:A,A{row})>1"), [true, true]);
  assert.deepEqual(result('=COUNTIF(B:B,"delivered")/COUNTA(A:A)*100'), [50, 50]);
  assert.deepEqual(result('=IF(AND(LEN(A{row})>=10,LEN(A{row})<=15),"OK","Check")'), ["OK", "OK"]);
  assert.deepEqual(result('=SUMIF(D:D,"refund",A:A)'), [1234567890, 1234567890]);
  assert.deepEqual(result('=ROUND(10/3,2)+SUM(1,2,3)'), [9.33, 9.33]);
  assert.deepEqual(result('=TRIM(SUBSTITUTE(" +91  123 ","+",""))'), ["91 123", "91 123"]);
  assert.deepEqual(result('=IF(OR(TRUE,FALSE),"Yes",1/0)'), ["Yes", "Yes"]);
});

test("formula errors, cycles and JavaScript are rejected without execution", () => {
  assert.deepEqual(result("=F{row}"), ["#CYCLE!", "#CYCLE!"]);
  assert.deepEqual(result("=1/0"), ["#DIV/0!", "#DIV/0!"]);
  assert.deepEqual(result("=A1"), ["#REF!", "#REF!"]);
  assert.deepEqual(result("=globalThis.process.exit()"), ["#ERROR!", "#ERROR!"]);
  assert.throws(() => buildPublishedSheet(rows, columns("=F{row}")), /Fix formula errors/);
});

test("published report contains calculated values and all columns, without raw formulas", () => {
  const published = buildPublishedSheet(rows, columns('=IF(D{row}="refund",0,12)'));
  assert.equal(published.rows[0].values.result, 12);
  assert.equal(published.rows[1].values.result, 0);
  assert.equal(published.columns.length, 6);
  assert.ok(!("formula" in published.columns[5]));
  assert.ok(!("cells" in published.rows[0]));
  assert.equal(rows[0].billingAction, "keep");
});

test("50,000-row duplicate formulas use cached column counts", () => {
  const data = Array.from({ length: 50_000 }, (_, i) => ({ rowNumber: i + 1, phoneNumber: String(910000000000 + i % 25_000), cells: {} }));
  const cols = columns("=COUNTIF(A:A,A{row})>1");
  const engine = createSheetEvaluator(data, cols);
  for (const row of data) assert.equal(engine.get(row, cols[5]), true);
});

test("column validation retains fixed addresses and prevents duplicate identifiers", () => {
  assert.throws(() => normalizeColumns([...BASE_COLUMNS, { id: "result", letter: "A" }]), /unique/);
  assert.throws(() => normalizeColumns(BASE_COLUMNS.slice(1)), /five built-in/);
});

test("buildFormattedReportTable formats headers and cells for both new and legacy reports", () => {
  const sampleEntries = [
    { rowNumber: 1, phoneNumber: "9163XXXXXX33", status: "delivered", category: "Delivered / Valid Numbers", billingAction: "keep", notes: "" },
    { rowNumber: 4, phoneNumber: "9188XXXXXX60", status: "failed", category: "Wrong Numbers", billingAction: "refund", notes: "" },
    { rowNumber: 17, phoneNumber: "9198XXXXXX66", status: "failed", category: "Not on WhatsApp Numbers", billingAction: "refund", notes: "" },
  ];
  const expected = [
    ["Row No.", "Recipient Number", "Delivery Status", "Failure Reason", "Credit Status", "Notes"],
    [1, "9163XXXXXX33", "Delivered", "Delivered / Valid Numbers", "Charged", "\u2014"],
    [4, "9188XXXXXX60", "Failed", "Wrong Numbers", "Refunded", "\u2014"],
    [17, "9198XXXXXX66", "Failed", "Not on WhatsApp Numbers", "Refunded", "\u2014"],
  ];

  const published = buildPublishedSheet(sampleEntries, BASE_COLUMNS);
  assert.deepEqual(buildFormattedReportTable(published).rows, expected);

  const legacyColumns = [
    { id: "phoneNumber", label: "Phone number", letter: "A", field: "phoneNumber", width: 190 },
    { id: "status", label: "Delivery status", letter: "B", field: "status", width: 150 },
    { id: "category", label: "Category", letter: "C", field: "category", width: 170 },
    { id: "billingAction", label: "Credit treatment", letter: "D", field: "billingAction", width: 150 },
    { id: "notes", label: "Notes", letter: "E", field: "notes", width: 220 },
  ];
  const legacyPublished = buildPublishedSheet(sampleEntries, legacyColumns);
  assert.deepEqual(buildFormattedReportTable(legacyPublished).rows, expected);
  const legacyLayout = [{ id: "category", label: "Delivery Reason" }];
  assert.equal(buildFormattedReportTable(legacyPublished, legacyLayout).header[0], "Failure Reason");

  const customSheet = buildPublishedSheet(
    [{ rowNumber: 2, phoneNumber: "9199XXXXXX00", status: "failed", category: "Blocked Number", billingAction: "keep", notes: "Retry later", cells: { extra: "VIP" } }],
    [...BASE_COLUMNS, { id: "extra", label: "Segment", letter: "F" }]
  );
  assert.deepEqual(buildFormattedReportTable(customSheet).rows, [
    ["Row No.", "Recipient Number", "Delivery Status", "Failure Reason", "Credit Status", "Notes", "Segment"],
    [2, "9199XXXXXX00", "Failed", "Blocked Number", "Charged", "Retry later", "VIP"],
  ]);
});

test("Excel uses the saved box titles for every delivery status", () => {
  const sheet = buildPublishedSheet([
    { rowNumber: 1, status: "sent", tabKey: "wrong", category: "Wrong Numbers" },
    { rowNumber: 2, status: "congestion", tabKey: "custom_1", category: "Busy network" },
    { rowNumber: 3, status: "failed", tabKey: "duplicate", category: "Duplicate number" },
    { rowNumber: 4, status: "failed", tabKey: "unmapped", category: "Not Delivered" },
    { rowNumber: 5, status: "congestion", tabKey: "delivered", category: "Delivered / Valid Numbers" },
    { rowNumber: 6, status: "delivered", tabKey: "non_whatsapp", category: "Not on WhatsApp Numbers" },
    { rowNumber: 7, status: "delivered" },
  ]);
  sheet.categoryTitles = reportCategoryTitles([{ key: "custom_1", label: "Busy network" }], { wrong: "Check these numbers", duplicate: "Repeated numbers" });

  assert.deepEqual(buildFormattedReportTable(sheet).rows.slice(1).map((row) => row.slice(2, 4)), [
    ["Sent", "Check these numbers"],
    ["Congestion", "Busy network"],
    ["Failed", "Repeated numbers"],
    ["Failed", "Not Delivered"],
    ["Congestion", "Delivered / valid"],
    ["Delivered", "Not on WhatsApp"],
    ["Delivered", "\u2014"],
  ]);
});

test("explicit reasons export as notes independently of category and credit status", () => {
  const entries = [
    { rowNumber: 1, tabKey: "wrong", status: "sent", category: "Wrong Numbers", billingAction: "keep" },
    { rowNumber: 2, tabKey: "wrong", status: "failed", category: "Wrong Numbers", billingAction: "keep", notes: "Already listed in row 1." },
    { rowNumber: 3, tabKey: "wrong", status: "congestion", category: "Wrong Numbers", billingAction: "refund" },
    { rowNumber: 4, tabKey: "other", status: "failed", category: "Legacy category", billingAction: "refund" },
    { rowNumber: 5, tabKey: "other", status: "sent", category: "Legacy category", billingAction: "keep" },
    { rowNumber: 6, tabKey: "wrong", status: "delivered", category: "Wrong Numbers", billingAction: "keep" },
  ];
  const categoryReasons = normalizeReportCategoryReasons({
    wrong: { sent: "Awaiting delivery confirmation", failed: "  Recipient could not be reached  ", congestion: "Provider throttling" },
    other: { failed: "", sent: "  " },
  });
  const before = buildFormattedReportTable(buildPublishedSheet(entries)).rows;
  const after = buildFormattedReportTable(buildPublishedSheet(entries, BASE_COLUMNS, categoryReasons)).rows;

  assert.deepEqual(before[1].slice(2, 5), ["Sent", "Wrong numbers", "Charged"]);
  assert.deepEqual(before[2].slice(2, 5), ["Failed", "Wrong numbers", "Charged"]);
  assert.deepEqual(after.slice(1).map((row) => row.slice(2)), [
    ["Sent", "Wrong numbers", "Charged", "Awaiting delivery confirmation"],
    ["Failed", "Wrong numbers", "Charged", "Already listed in row 1.\nRecipient could not be reached"],
    ["Congestion", "Wrong numbers", "Refunded", "Provider throttling"],
    ["Failed", "Legacy category", "Refunded", "\u2014"],
    ["Sent", "Legacy category", "Charged", "\u2014"],
    ["Delivered", "Wrong numbers", "Charged", "\u2014"],
  ]);
  assert.throws(() => normalizeReportCategoryReasons({ wrong: { delivered: "Invalid Number" } }), /delivery reason/);
  const sheet = buildPublishedSheet(entries, BASE_COLUMNS, categoryReasons);
  assert.equal(buildFormattedReportTable(sheet, [{ id: "category", label: "Reason for review" }]).header[0], "Reason for review");
});
