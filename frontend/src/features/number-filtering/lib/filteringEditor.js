import {
  FILTERING_RESULT_CATEGORIES, LEGACY_FILTERING_CATEGORY, isFilteringDuplicateCategory, parseFilteringRows,
} from "../../../../../shared/numberFiltering.js";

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
