import assert from "node:assert/strict";
import { test } from "node:test";
import { matchCategorizedFilteringResults } from "../../../../../shared/numberFiltering.js";
import { filteringReportChanges, getSubmittedFilteringRows, makeEditorCategories, pasteFilteringNumbers } from "./filteringEditor.js";

const first = "919876543210";
const second = "919876543211";
const submitted = getSubmittedFilteringRows({ submittedNumbers: `${first}\n${first}\n${second}`, submittedRowNumbers: [1, 3, 5] });
const categories = makeEditorCategories({}, submitted).map(category => (
  category.id === "valid" ? { ...category, numbers: `${first}\n${second}` } : category
));

test("duplicate validation follows the category name and assigns the extra submitted row", () => {
  const renamed = [
    { id: "custom", label: "DUPLICATE  NUMBERS", numbers: first },
    ...categories.map(category => {
      if (category.id === "duplicates") return { ...category, label: "Needs review", numbers: second };
      if (category.id === "valid") return { ...category, numbers: first };
      return category;
    }),
  ];
  const result = matchCategorizedFilteringResults(renamed, submitted);
  assert.equal(result.invalidCount, 0);
  assert.deepEqual(result.rows, [
    { rowNumber: 1, phoneNumber: first, category: "valid" },
    { rowNumber: 3, phoneNumber: first, category: "custom" },
    { rowNumber: 5, phoneNumber: second, category: "duplicates" },
  ]);

  const invalid = matchCategorizedFilteringResults([{ ...renamed[0], numbers: second }, ...renamed.slice(1)], submitted);
  assert.equal(invalid.invalidCount, 1);
  assert.equal(invalid.issues[0].categoryId, "custom");
  assert(invalid.issues[0].message.includes(renamed[0].label));
  assert.match(matchCategorizedFilteringResults([...renamed, { id: "other", label: "Duplicates", numbers: "" }], submitted).error, /Use one Duplicates category/);
  assert.match(matchCategorizedFilteringResults([...renamed, { id: "other", label: "needs review", numbers: "" }], submitted).error, /unique category name/);
});

test("review compares visible category names and assignments by original row", () => {
  const previous = { categories: [{ id: "custom", label: "Try again" }], rows: [{ rowNumber: 5, phoneNumber: second, category: "custom" }] };
  const current = {
    categories: [{ id: "custom", label: "Check later" }],
    rows: [{ rowNumber: 1, phoneNumber: first, category: "custom" }, { rowNumber: 5, phoneNumber: second, category: "custom" }],
  };
  const changes = filteringReportChanges(previous, current);
  assert.deepEqual(changes.map(({ rowNumber, previous, current }) => [rowNumber, previous, current]), [
    [1, undefined, "Check later"], [5, "Try again", "Check later"],
  ]);
});

test("pasting a batch moves its valid assignments and keeps the extra row in Duplicates", () => {
  const preview = matchCategorizedFilteringResults(categories, submitted);
  const result = pasteFilteringNumbers(categories, "wrong", `${first}\r\n${second}\r\n${first}\r\n919876543299`, 0, 0, submitted, preview);
  assert.equal(result.movedCount, 2);
  assert.equal(result.rejectedCount, 2);
  assert.deepEqual(result.issues.map(issue => issue.lineNumber), [3, 4]);
  assert.equal(categories.find(category => category.id === "valid").numbers, `${first}\n${second}`);
  const updated = matchCategorizedFilteringResults(result.categories, submitted);
  assert.equal(updated.invalidCount, 0);
  assert.deepEqual(updated.rows.map(({ rowNumber, category }) => [rowNumber, category]), [[1, "wrong"], [3, "duplicates"], [5, "wrong"]]);
});

test("pasting into a renamed duplicate category can move an extra row but keeps the first copy", () => {
  const renamed = [...categories.map(category => category.id === "duplicates" ? { ...category, label: "Needs review" } : category),
    { id: "custom", label: "Duplicate numbers", numbers: "" }];
  const preview = matchCategorizedFilteringResults(renamed, submitted);
  const result = pasteFilteringNumbers(renamed, "custom", `${first}\n${second}`, 0, 0, submitted, preview);
  assert.equal(result.movedCount, 1);
  assert.match(result.issues[0].message, /extra copies/);
  const updated = matchCategorizedFilteringResults(result.categories, submitted);
  assert.equal(updated.invalidCount, 0);
  assert.deepEqual(updated.rows.map(({ rowNumber, category }) => [rowNumber, category]), [[1, "valid"], [3, "custom"], [5, "valid"]]);
});

test("a rejected paste leaves selected rows in place and mid-line paste keeps native editing", () => {
  const preview = matchCategorizedFilteringResults(categories, submitted);
  const invalidReplace = pasteFilteringNumbers(categories, "valid", "123", 0, first.length, submitted, preview);
  assert.equal(invalidReplace.rejectedCount, 1);
  assert.equal(invalidReplace.categories, undefined);
  assert.equal(pasteFilteringNumbers(categories, "valid", second, 5, 5, submitted, preview), null);
});

test("pasting a full number after an existing line adds a separator", () => {
  const edited = categories.map(category => {
    if (category.id === "valid") return { ...category, numbers: first };
    if (category.id === "wrong") return { ...category, numbers: second };
    return category;
  });
  const preview = matchCategorizedFilteringResults(edited, submitted);
  const result = pasteFilteringNumbers(edited, "wrong", first, second.length, second.length, submitted, preview);
  assert.equal(result.movedCount, 1);
  assert.equal(result.categories.find(category => category.id === "wrong").numbers, `${second}\n${first}`);
});
