import {
  FILTERING_RESULT_CATEGORIES, LEGACY_FILTERING_CATEGORY, MAX_FILTERING_ROWS,
  isFilteringDuplicateCategory, matchCategorizedFilteringResults, parseFilteringRows,
} from "../../../../../shared/numberFiltering.js";
import { countReportNumbers } from "../../campaigns/lib/reportCategoryNumbers.js";

export function getSubmittedFilteringRows(request) {
  return parseFilteringRows(request.submittedNumbers || "").rows.map((row, index) => ({
    ...row, rowNumber: request.submittedRowNumbers?.[index] ?? row.rowNumber,
  }));
}

export function getPublishedFilteringResults(request) {
  if (request.publishedResults) return request.publishedResults;
  const rows = parseFilteringRows(request.publishedNumbers || "").rows;
  return {
    categories: [...FILTERING_RESULT_CATEGORIES, ...(rows.length ? [LEGACY_FILTERING_CATEGORY] : [])],
    rows: rows.map(row => ({ ...row, category: LEGACY_FILTERING_CATEGORY.id })),
  };
}

export function makeEditorCategories(request, submittedRows) {
  const saved = request.draftResults ?? request.publishedResults;
  if (saved) {
    const numbers = new Map(saved.categories.map(category => [category.id, []]));
    for (const row of saved.rows) numbers.get(row.category)?.push(row.phoneNumber);
    return saved.categories.map(category => ({ ...category, numbers: numbers.get(category.id).join("\n") }));
  }
  const oldNumbers = request.draftNumbers || request.publishedNumbers;
  if (oldNumbers) return [
    ...FILTERING_RESULT_CATEGORIES.map(category => ({ ...category, numbers: "" })),
    { ...LEGACY_FILTERING_CATEGORY, numbers: oldNumbers },
  ];

  const repeats = [];
  const seen = new Set();
  for (const row of submittedRows) {
    if (seen.has(row.phoneNumber)) repeats.push(row.phoneNumber);
    seen.add(row.phoneNumber);
  }
  return FILTERING_RESULT_CATEGORIES.map(category => ({
    ...category, numbers: isFilteringDuplicateCategory(category.label) ? repeats.join("\n") : "",
  }));
}

export function filteringReportChanges(previous, current) {
  const describeRows = (result) => {
    const labels = new Map(result.categories.map(({ id, label }) => [id, label]));
    return new Map(result.rows.map(row => [row.rowNumber, { ...row, label: labels.get(row.category) ?? LEGACY_FILTERING_CATEGORY.label }]));
  };
  const before = describeRows(previous);
  const after = describeRows(current);
  const rows = [];
  for (const row of after.values()) {
    const old = before.get(row.rowNumber);
    if (old?.label !== row.label) rows.push({ ...row, previous: old?.label, current: row.label });
    before.delete(row.rowNumber);
  }
  for (const row of before.values()) rows.push({ ...row, previous: row.label });
  return rows.sort((a, b) => a.rowNumber - b.rowNumber);
}

export function pasteFilteringNumbers(categories, categoryId, text, start, end, submittedRows, preview) {
  const target = categories.find(({ id }) => id === categoryId);
  const current = target.numbers.replace(/\r\n?/g, "\n");
  const atLineBreak = offset => offset === 0 || offset === current.length || current[offset] === "\n" || current[offset - 1] === "\n";
  if (!text.trim() || !atLineBreak(start) || !atLineBreak(end)) return null;

  const parsed = parseFilteringRows(text);
  if (parsed.error || preview.error) return { error: parsed.error || preview.error };

  const before = current.slice(0, start);
  const selection = current.slice(start, end);
  const after = current.slice(end);
  const kept = countReportNumbers(parseFilteringRows([before, after].filter(Boolean).join("\n")).rows.map(row => row.phoneNumber));
  const replaced = countReportNumbers(parseFilteringRows(selection).rows.map(row => row.phoneNumber));
  const submittedCounts = countReportNumbers(submittedRows.map(row => row.phoneNumber));
  const duplicates = new Set(categories.filter(category => isFilteringDuplicateCategory(category.label)).map(category => category.id));
  const intoDuplicates = duplicates.has(categoryId);
  const protectedCopies = countReportNumbers(preview.rows.filter(row => duplicates.has(row.category)).map(row => row.phoneNumber));

  const accepted = [];
  const acceptedCounts = new Map();
  const issues = [...parsed.invalidEntries];
  let rejectedCount = parsed.invalidCount;
  for (const { phoneNumber, rowNumber } of parsed.rows) {
    const submitted = submittedCounts.get(phoneNumber) || 0;
    const capacity = submitted - (intoDuplicates ? 1 : protectedCopies.get(phoneNumber) || 0);
    const used = (kept.get(phoneNumber) || 0) + (acceptedCounts.get(phoneNumber) || 0);
    if (used < capacity) {
      accepted.push(phoneNumber);
      acceptedCounts.set(phoneNumber, (acceptedCounts.get(phoneNumber) || 0) + 1);
      continue;
    }
    rejectedCount++;
    const message = !submitted ? "This number was not in the original upload."
      : intoDuplicates && submitted === 1 ? "Only extra copies belong in this category."
      : "There are no more uploaded rows for this number that can go in this category.";
    issues.push({ lineNumber: rowNumber, message });
  }
  const feedback = { issues: issues.sort((a, b) => a.lineNumber - b.lineNumber).slice(0, 10), rejectedCount };
  if (!accepted.length || (rejectedCount && selection.trim())) return feedback;

  const firstRows = new Map();
  for (const row of submittedRows) if (!firstRows.has(row.phoneNumber)) firstRows.set(row.phoneNumber, row.rowNumber);
  const toMove = new Map(Array.from(acceptedCounts, ([phone, count]) => [phone, count - (replaced.get(phone) || 0)]));
  const removals = new Map();
  let movedCount = 0;
  for (const { category, phoneNumber, rowNumber } of preview.rows) {
    const remaining = toMove.get(phoneNumber) || 0;
    if (remaining <= 0 || category === categoryId || duplicates.has(category)
      || (intoDuplicates && rowNumber === firstRows.get(phoneNumber))) continue;

    if (!removals.has(category)) removals.set(category, new Map());
    const categoryRemovals = removals.get(category);
    categoryRemovals.set(phoneNumber, (categoryRemovals.get(phoneNumber) || 0) + 1);
    toMove.set(phoneNumber, remaining - 1);
    movedCount++;
  }

  const prefix = before && !before.endsWith("\n") ? `${before}\n` : before;
  const suffix = after && !after.startsWith("\n") ? `\n${after}` : after;
  const inserted = accepted.join("\n");
  const next = categories.map(category => {
    if (category.id === categoryId) return { ...category, numbers: `${prefix}${inserted}${suffix}` };
    const remaining = removals.get(category.id);
    if (!remaining) return category;

    const lines = category.numbers.split(/\r\n?|\n/).filter(line => {
      const count = remaining.get(line);
      if (!count) return true;
      remaining.set(line, count - 1);
      return false;
    });
    return { ...category, numbers: lines.join("\n") };
  });

  if (next.reduce((length, category) => length + category.numbers.length, 0) > MAX_FILTERING_ROWS * 14) {
    return { error: "The combined result lists are too large for this request." };
  }
  if (preview.invalidCount) {
    const result = matchCategorizedFilteringResults(next, submittedRows);
    const assigned = countReportNumbers(result.rows.filter(row => row.category === categoryId).map(row => row.phoneNumber));
    if (result.error || Array.from(acceptedCounts).some(([phone, count]) => (assigned.get(phone) || 0) < count + (kept.get(phone) || 0))) {
      return { error: "Fix the conflicting assignments before pasting these numbers." };
    }
  }
  return { ...feedback, categories: next, movedCount, addedCount: accepted.length, cursor: prefix.length + inserted.length };
}
