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

export function findUnassignedReportRows(rows, primaryNumbers, duplicateNumbers) {
  const assignedPrimary = countReportNumbers(primaryNumbers);
  const reportPrimary = new Set(rows.filter((row) => row.initialTab !== "duplicate").map((row) => row.phoneNumber));
  const assignedDuplicates = countReportNumbers(duplicateNumbers);

  return rows.filter(({ phoneNumber, initialTab }) => {
    // A singleton from a legacy Duplicate category can move to another category.
    const useDuplicates = initialTab === "duplicate" && (reportPrimary.has(phoneNumber) || !assignedPrimary.has(phoneNumber));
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

export function findMovedDuplicateRows(rows, primaryNumbers, duplicateNumbers) {
  const remaining = countReportNumbers(duplicateNumbers);
  const repeats = rows.filter((row) => row.isDuplicate);
  // Keep the same row IDs in Duplicates where possible when the report is reopened.
  const ordered = repeats.filter((row) => row.initialTab === "duplicate")
    .concat(repeats.filter((row) => row.initialTab !== "duplicate"));
  const moved = new Set();

  for (const { phoneNumber, rowNumber } of ordered) {
    const count = remaining.get(phoneNumber) ?? 0;
    if (count > 0) remaining.set(phoneNumber, count - 1);
    else if (primaryNumbers.has(phoneNumber)) moved.add(rowNumber);
  }
  return moved;
}
