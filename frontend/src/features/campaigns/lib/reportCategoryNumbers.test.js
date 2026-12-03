import assert from "node:assert/strict";
import test from "node:test";
import { buildReportCategoryEntries, findUnassignedReportRows, moveReportCategoryNumbers, validateReportCategoryNumbers } from "./reportCategoryNumbers.js";

const knownNumbers = new Set(["919876543210", "919876543211", "123", "invalid"]);

test("reports malformed lines without combining or stripping their contents", () => {
  const result = validateReportCategoryNumbers(
    "919876543210\r\n\r\n919876543211,919876543212\r\nwrong919876543211\r\n123456789\r\n9198765432120\r\n 919876543212 ",
    { knownNumbers },
  );

  assert.deepEqual(result.phoneNumbers, ["919876543210", "919876543212"]);
  assert.deepEqual(result.errors.map(({ lineNumber }) => lineNumber), [3, 4, 5, 6]);
  assert.equal(result.errorCount, 4);
});

test("preserves older imported values while flagging repeats in an ordinary category", () => {
  const result = validateReportCategoryNumbers("123\ninvalid\n919876543210\n919876543210", { knownNumbers });

  assert.deepEqual(result.phoneNumbers, ["123", "invalid", "919876543210"]);
  assert.deepEqual(result.errors.map(({ lineNumber }) => lineNumber), [4]);
  assert.match(result.errors[0].message, /already listed/);
});

test("allows a duplicate occurrence for each existing duplicate row", () => {
  const duplicateSlots = new Map([["919876543210", 2]]);
  const result = validateReportCategoryNumbers("919876543210\n919876543210\n919876543210\n919876543211", {
    knownNumbers,
    duplicateSlots,
  });

  assert.deepEqual(result.phoneNumbers, ["919876543210", "919876543210"]);
  assert.deepEqual(result.errors.map(({ lineNumber }) => lineNumber), [3, 4]);
  assert.match(result.errors[0].message, /already listed/);
  assert.match(result.errors[1].message, /no duplicate row/);
});

test("allows new recipients in a charged category and checks the original upload for refunds", () => {
  const text = "919876543210\n919876543211\n919876543212";
  const refunded = validateReportCategoryNumbers(text, { knownNumbers, refundableNumbers: new Set(["919876543210"]) });
  const charged = validateReportCategoryNumbers(text, { knownNumbers });

  assert.deepEqual(refunded.phoneNumbers, ["919876543210"]);
  assert.deepEqual(refunded.errors.map(({ lineNumber }) => lineNumber), [2, 3]);
  assert.match(refunded.errors[0].message, /original upload/);
  assert.deepEqual(charged.phoneNumbers, text.split("\n"));
  assert.equal(charged.errorCount, 0);
});

test("counts errors beyond those displayed in the box", () => {
  const result = validateReportCategoryNumbers("no number\n".repeat(10), { knownNumbers });

  assert.equal(result.errors.length, 5);
  assert.equal(result.errorCount, 10);
});

test("checks each original occurrence against the category boxes in upload order", () => {
  const first = "919876543210";
  const second = "919876543211";
  const rows = [
    { rowNumber: 1, phoneNumber: first, initialTab: "delivered" },
    { rowNumber: 2, phoneNumber: first, initialTab: "duplicate" },
    { rowNumber: 3, phoneNumber: second, initialTab: "wrong" },
    { rowNumber: 4, phoneNumber: first, initialTab: "duplicate" },
  ];

  assert.deepEqual(findUnassignedReportRows(rows, [first], [first]), [rows[2], rows[3]]);
  assert.deepEqual(findUnassignedReportRows(rows, [second], [first, first]), [rows[0]]);
  assert.deepEqual(findUnassignedReportRows(rows, [first, second], [first, first]), []);
});

test("counts a moved legacy singleton as categorized", () => {
  const rows = [{ rowNumber: 1, phoneNumber: "919876543210", initialTab: "duplicate" }];

  assert.deepEqual(findUnassignedReportRows(rows, [rows[0].phoneNumber], []), []);
  assert.deepEqual(findUnassignedReportRows(rows, [], []), rows);
});

test("preserves repeated invalid text stored as separate original rows", () => {
  const rows = [1, 2].map((rowNumber) => ({ rowNumber, phoneNumber: "invalid", initialTab: "wrong" }));
  const result = validateReportCategoryNumbers("invalid\ninvalid\ninvalid", {
    knownNumbers,
    primarySlots: new Map([["invalid", 2]]),
  });

  assert.deepEqual(result.phoneNumbers, ["invalid", "invalid"]);
  assert.deepEqual(result.errors.map(({ lineNumber }) => lineNumber), [3]);
  assert.deepEqual(findUnassignedReportRows(rows, ["invalid"], []), [rows[1]]);
  assert.deepEqual(findUnassignedReportRows(rows, result.phoneNumbers, []), []);
});

test("moves removed duplicates to the assigned category and preserves prior row assignments", () => {
  const phoneNumber = "919876543210";
  const rows = [
    { rowNumber: 1, phoneNumber, initialTab: "delivered" },
    { rowNumber: 2, phoneNumber, initialTab: "delivered", isDuplicate: true },
    { rowNumber: 3, phoneNumber, initialTab: "duplicate", isDuplicate: true },
  ];
  const cards = [{ key: "delivered", label: "Delivered" }, { key: "duplicate", label: "Duplicates" }];
  const getTabs = (numberOfDuplicates) => buildReportCategoryEntries(rows, cards, {
    delivered: { phoneNumbers: [phoneNumber], status: "delivered", billing: "keep" },
    duplicate: { phoneNumbers: Array(numberOfDuplicates).fill(phoneNumber), status: "failed", billing: "refund" },
  }, { duplicateKey: "duplicate", deliveredKey: "delivered" }).map(({ tabKey }) => tabKey);
  assert.deepEqual(getTabs(1), ["delivered", "delivered", "duplicate"]);
  assert.deepEqual(getTabs(0), ["delivered", "delivered", "delivered"]);
  assert.deepEqual(getTabs(2), ["delivered", "duplicate", "duplicate"]);
});

test("editing a renamed duplicate box accepts singletons and preserves other occurrences and their billing", () => {
  const repeated = "919876543210";
  const singleton = "919876543211";
  const primarySlots = new Map([[repeated, 2], [singleton, 1]]);
  const texts = { delivered: [repeated, singleton].join("\n"), duplicate: repeated };
  const options = { knownNumbers, primarySlots, duplicateKey: null };
  const updated = moveReportCategoryNumbers(texts, "duplicate", [repeated, singleton].join("\n"), options);
  assert.equal(updated.delivered, repeated);

  const selected = validateReportCategoryNumbers(updated.duplicate, options);
  assert.equal(selected.errorCount, 0);
  const entries = buildReportCategoryEntries([
    { rowNumber: 1, phoneNumber: repeated, initialTab: "delivered" },
    { rowNumber: 2, phoneNumber: repeated, initialTab: "duplicate", isDuplicate: true },
    { rowNumber: 3, phoneNumber: singleton, initialTab: "delivered" },
  ], [{ key: "delivered", label: "Delivered" }, { key: "duplicate", label: "Provider rejected" }], {
    delivered: { phoneNumbers: [repeated], status: "delivered", billing: "keep" },
    duplicate: { ...selected, status: "failed", billing: "refund" },
  }, { duplicateKey: null, deliveredKey: "delivered" });
  assert.deepEqual(entries.map(({ rowNumber, tabKey, billingAction }) => [rowNumber, tabKey, billingAction]), [
    [1, "delivered", "keep"], [2, "duplicate", "refund"], [3, "duplicate", "refund"],
  ]);
});

test("a custom Duplicate box accepts only the extra occurrence and wins its own row", () => {
  const repeated = "919876543210";
  const singleton = "919876543211";
  const selected = validateReportCategoryNumbers([repeated, singleton].join("\n"), {
    knownNumbers, duplicateSlots: new Map([[repeated, 1]]),
  });
  assert.deepEqual(selected.phoneNumbers, [repeated]);
  assert.match(selected.errors[0].message, /no duplicate row/);
  const entries = buildReportCategoryEntries([
    { rowNumber: 1, phoneNumber: repeated, initialTab: "delivered" },
    { rowNumber: 2, phoneNumber: repeated, initialTab: "duplicate", isDuplicate: true },
  ], [{ key: "delivered", label: "Delivered" }, { key: "custom_repeat", label: "Duplicate" }], {
    delivered: { phoneNumbers: [repeated], status: "delivered", billing: "keep" },
    custom_repeat: { ...selected, status: "failed", billing: "refund" },
  }, { duplicateKey: "custom_repeat", deliveredKey: "delivered" });
  assert.deepEqual(entries.map(({ rowNumber, tabKey }) => [rowNumber, tabKey]), [[1, "delivered"], [2, "custom_repeat"]]);
});

test("a renamed Delivered box receives only the rows assigned to it", () => {
  const phoneNumber = "919876543210";
  const entries = buildReportCategoryEntries([
    { rowNumber: 1, phoneNumber, initialTab: "all", status: "queued", billingAction: "keep" },
  ], [{ key: "delivered", label: "Under review" }], {
    delivered: { phoneNumbers: [], status: "failed", billing: "refund" },
  }, { duplicateKey: null, deliveredKey: null });
  assert.equal(entries[0].tabKey, "all");
  assert.equal(entries[0].status, "queued");
  assert.equal(entries[0].billingAction, "keep");
});
