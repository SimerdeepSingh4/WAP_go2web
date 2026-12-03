import { campaignRecipientError, campaignRecipientLines } from "../../../../../shared/campaignRecipients.js";

const MAX_VISIBLE_ERRORS = 5;

export function validateReportCategoryNumbers(text, { knownNumbers, primarySlots, duplicateSlots, refundableNumbers }) {
  const phoneNumbers = [];
  const errors = [];
  let errorCount = 0;
  const occurrences = new Map();

  for (const { value, lineNumber } of campaignRecipientLines(text)) {
    const phone = value.trim();
    const limit = duplicateSlots ? (duplicateSlots.get(phone) ?? 0) : (primarySlots?.get(phone) ?? 1);
    const used = occurrences.get(phone) ?? 0;
    // Previously saved recipients can include invalid input from older campaigns.
    let message = knownNumbers.has(phone) ? null : campaignRecipientError(phone);

    if (!message && used >= limit) {
      if (!duplicateSlots) message = "This number is already listed in this category.";
      else if (limit === 0) message = "This number has no duplicate row in the report.";
      else message = "All duplicate rows for this number are already listed.";
    }

    if (!message) {
      occurrences.set(phone, used + 1);
      if (refundableNumbers && !refundableNumbers.has(phone)) {
        message = "This number is outside the original upload. Use a Charged category.";
      } else {
        phoneNumbers.push(phone);
      }
    }

    if (message) {
      errorCount++;
      if (errors.length < MAX_VISIBLE_ERRORS) errors.push({ lineNumber, message });
    }
  }

  return { phoneNumbers, errors, errorCount };
}

export function findUnassignedReportRows(rows, primaryNumbers, duplicateNumbers, duplicateKey = "duplicate") {
  const assignedPrimary = countReportNumbers(primaryNumbers);
  const reportPrimary = new Set(rows.filter((row) => row.initialTab !== duplicateKey).map((row) => row.phoneNumber));
  const assignedDuplicates = countReportNumbers(duplicateNumbers);

  return rows.filter(({ phoneNumber, initialTab }) => {
    // A singleton from a legacy Duplicate category can move to another category.
    const useDuplicates = duplicateKey && initialTab === duplicateKey && (reportPrimary.has(phoneNumber) || !assignedPrimary.has(phoneNumber));
    const slots = useDuplicates ? assignedDuplicates : assignedPrimary;
    const remaining = slots.get(phoneNumber) ?? 0;
    if (!remaining) return true;
    if (remaining === 1) slots.delete(phoneNumber);
    else slots.set(phoneNumber, remaining - 1);
    return false;
  });
}

export function countReportNumbers(numbers) {
  const counts = new Map();
  for (const phone of numbers) counts.set(phone, (counts.get(phone) ?? 0) + 1);
  return counts;
}

export function moveReportCategoryNumbers(texts, categoryKey, text, { knownNumbers, primarySlots, duplicateKey }) {
  const next = { ...texts, [categoryKey]: text };
  if (categoryKey === duplicateKey) return next;
  const pasted = countReportNumbers(validateReportCategoryNumbers(text, { knownNumbers, primarySlots }).phoneNumbers);
  if (!pasted.size) return next;

  const otherBoxes = Object.entries(texts).filter(([key]) => key !== categoryKey && key !== duplicateKey);
  const others = countReportNumbers(otherBoxes.flatMap(([, value]) => campaignRecipientLines(value).map(({ value: line }) => line.trim())));
  const excess = new Map();
  for (const [phone, count] of pasted) {
    const over = count + (others.get(phone) ?? 0) - (primarySlots.get(phone) ?? 1);
    if (over > 0) excess.set(phone, over);
  }
  if (!excess.size) return next;
  for (const [key, value] of otherBoxes) {
    next[key] = value.split(/\r\n?|\n/).filter((line) => {
      const phone = line.trim();
      const over = excess.get(phone) ?? 0;
      if (!over) return true;
      excess.set(phone, over - 1);
      return false;
    }).join("\n");
  }
  return next;
}

function takeCategorySlot(slots, key) {
  const count = slots.get(key) ?? 0;
  if (count === 1) slots.delete(key);
  else if (count > 1) slots.set(key, count - 1);
  return count > 0;
}

export function buildReportCategoryEntries(rows, cards, stats, { duplicateKey, deliveredKey }) {
  const byKey = new Map(cards.map(({ key, label }) => [key, { key, label, ...stats[key] }]));
  const slotsByPhone = new Map();
  for (const [key, { phoneNumbers }] of byKey) {
    for (const phone of phoneNumbers) {
      if (!slotsByPhone.has(phone)) slotsByPhone.set(phone, new Map());
      const slots = slotsByPhone.get(phone);
      slots.set(key, (slots.get(key) ?? 0) + 1);
    }
  }

  const rowsByPhone = new Map();
  for (const row of rows) {
    if (!rowsByPhone.has(row.phoneNumber)) rowsByPhone.set(row.phoneNumber, []);
    rowsByPhone.get(row.phoneNumber).push(row);
  }

  const assigned = new Map();
  for (const [phone, matchingRows] of rowsByPhone) {
    const slots = slotsByPhone.get(phone) ?? new Map();
    if (slots.has(duplicateKey)) {
      const candidates = matchingRows.filter((row) => row.isDuplicate || (matchingRows.length === 1 && row.legacyDuplicate));
      const ordered = candidates.filter((row) => row.initialTab === duplicateKey)
        .concat(candidates.filter((row) => row.initialTab !== duplicateKey));
      for (const row of ordered) if (takeCategorySlot(slots, duplicateKey)) assigned.set(row, duplicateKey);
      slots.delete(duplicateKey);
    }
    for (const row of matchingRows) {
      if (!assigned.has(row) && takeCategorySlot(slots, row.initialTab)) assigned.set(row, row.initialTab);
    }
    for (const row of matchingRows) {
      const nextKey = slots.keys().next().value;
      if (!assigned.has(row) && takeCategorySlot(slots, nextKey)) assigned.set(row, nextKey);
    }
    // Removing an occurrence from the duplicate box gives it the number's ordinary category.
    // With no duplicate box, keep each explicit occurrence in its chosen category.
    if (duplicateKey) {
      const normalRow = matchingRows.find((row) => assigned.has(row) && assigned.get(row) !== duplicateKey);
      for (const row of matchingRows) {
        if (row.isDuplicate && !assigned.has(row)) assigned.set(row, normalRow ? assigned.get(normalRow) : duplicateKey);
      }
    }
  }

  function entryFor(row, key) {
    const card = byKey.get(key);
    return {
      rowNumber: row.rowNumber,
      phoneNumber: row.phoneNumber,
      notes: row.notes || "",
      cells: row.cells || {},
      status: card?.status ?? (row.status || "queued"),
      classification: card?.key ?? "all",
      category: card?.label ?? "All",
      tabKey: card?.key ?? "all",
      billingAction: card?.billing ?? (row.billingAction === "refund" ? "refund" : "keep"),
      ...(row.isDuplicate && card && card.key !== duplicateKey ? { duplicateCategoryOverride: true } : {}),
    };
  }
  const entries = rows.map((row) => entryFor(row, assigned.get(row) ?? deliveredKey));
  let nextRow = entries.reduce((max, row) => Math.max(max, row.rowNumber), 0) + 1;
  for (const [phoneNumber, slots] of slotsByPhone) {
    if (!rowsByPhone.has(phoneNumber)) entries.push(entryFor({ rowNumber: nextRow++, phoneNumber }, slots.keys().next().value));
  }
  return entries;
}
