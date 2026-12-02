import assert from "node:assert/strict";
import test from "node:test";
import { findMovedDuplicateRows, findUnassignedReportRows, validateReportCategoryNumbers } from "./reportCategoryNumbers.js";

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
  const primaryNumbers = new Set([phoneNumber]);

  assert.deepEqual([...findMovedDuplicateRows(rows, primaryNumbers, [phoneNumber])], [2]);
  assert.deepEqual(findMovedDuplicateRows(rows, primaryNumbers, []), new Set([2, 3]));
  assert.equal(findMovedDuplicateRows(rows, primaryNumbers, [phoneNumber, phoneNumber]).size, 0);
  assert.equal(findMovedDuplicateRows(rows, new Set(), []).size, 0);
});
