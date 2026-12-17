export const REPORT_ROW_COLUMN_LABEL = "Row No.";
export const MAX_EXCEL_COLUMNS = 50;
export const REPORT_DELIVERY_STATUSES = Object.freeze(["delivered", "sent", "congestion", "failed"]);
export const REPORT_REASON_STATUSES = Object.freeze(["sent", "failed", "congestion"]);
export const MAX_REPORT_REASON_LENGTH = 160;

export const DEFAULT_REPORT_CATEGORY_LABELS = Object.freeze({
  delivered: "Delivered / Valid Numbers",
  duplicate: "Duplicate Numbers",
  wrong: "Wrong Numbers",
  non_whatsapp: "Not on WhatsApp Numbers",
});

export const DEFAULT_REPORT_CATEGORY_TITLES = Object.freeze({
  delivered: "Delivered / valid",
  duplicate: "Duplicates",
  wrong: "Wrong numbers",
  non_whatsapp: "Not on WhatsApp",
});

export function reportCategoryTitles(customTabs, labels) {
  const tabs = Array.isArray(customTabs) ? customTabs : [];
  const customTitles = Object.fromEntries(tabs.filter((tab) => typeof tab?.key === "string" && typeof tab.label === "string")
    .map(({ key, label }) => [key, label]));
  return { ...DEFAULT_REPORT_CATEGORY_TITLES, ...customTitles, ...labels };
}

const reportCategoryAliases = new Map([
  ["delivered", "delivered"], ["delivered / valid", "delivered"], ["delivered / valid numbers", "delivered"],
  ["duplicate", "duplicate"], ["duplicates", "duplicate"], ["duplicate number", "duplicate"], ["duplicate numbers", "duplicate"],
  ["wrong number", "wrong"], ["wrong numbers", "wrong"],
  ["not on whatsapp", "non_whatsapp"], ["not on whatsapp numbers", "non_whatsapp"],
]);

export function reportCategoryRole(name) {
  return reportCategoryAliases.get(String(name ?? "").trim().toLowerCase().replace(/\s*\/\s*/g, " / ").replace(/\s+/g, " "));
}

export function reportCategoryRoles(customTabs, labels) {
  const builtIns = Object.entries(DEFAULT_REPORT_CATEGORY_LABELS).map(([key, label]) => ({ key, label }));
  const roles = {};
  for (const tab of [...builtIns, ...(Array.isArray(customTabs) ? customTabs : [])]) {
    if (typeof tab?.key !== "string") continue;
    const label = labels?.[tab.key] ?? tab.label;
    const role = reportCategoryRole(label);
    if (role && !roles[role]) roles[role] = { key: tab.key, label };
  }
  return roles;
}

const EXCEL_ROW_COLUMN_ID = "row:number";

export const BASE_COLUMNS = [
  { id: "phoneNumber", label: "Recipient Number", letter: "A", field: "phoneNumber", width: 190 },
  { id: "status", label: "Delivery Status", letter: "B", field: "status", width: 150 },
  { id: "category", label: "Failure Reason", letter: "C", field: "category", width: 170 },
  { id: "billingAction", label: "Credit Status", letter: "D", field: "billingAction", width: 150 },
  { id: "notes", label: "Notes", letter: "E", field: "notes", width: 220 },
];

const REPORT_COLUMN_LABELS = Object.freeze(
  Object.fromEntries(BASE_COLUMNS.map((column) => [column.field, column.label]))
);

export const NO_REPORT_REASON = "\u2014";
const FAILURE_REASON_ALIASES = new Map([
  ["-", NO_REPORT_REASON],
  ["delivered", NO_REPORT_REASON],
  ["delivered / valid", NO_REPORT_REASON],
  ["delivered / valid numbers", NO_REPORT_REASON],
  ["successful / delivered", NO_REPORT_REASON],
  ["wrong numbers", "Invalid Number"],
  ["wrong number", "Invalid Number"],
  ["invalid number", "Invalid Number"],
  ["not on whatsapp numbers", "Not on WhatsApp"],
  ["not on whatsapp", "Not on WhatsApp"],
]);

/** Return the customer-facing header label for a report column (supports legacy saved sheets). */
export function formatReportColumnLabel(column) {
  const key = column?.field || column?.id;
  if (key && REPORT_COLUMN_LABELS[key]) return REPORT_COLUMN_LABELS[key];
  return String(column?.label || column?.id || "");
}

/** Format a delivery status code for report display and export. */
export function formatReportDeliveryStatus(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return "";
  if (normalized === "delivered") return "Delivered";
  if (normalized === "failed" || normalized === "not_sent" || normalized === "not sent") return "Failed";
  return normalized.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Format the delivery reason, including category labels on older failed reports. */
export function formatReportReason(value, row) {
  const rowStatus = reportRowStatus(row);
  if (!REPORT_REASON_STATUSES.includes(rowStatus) && rowStatus !== "not_sent" && rowStatus !== "not sent") return NO_REPORT_REASON;
  if (typeof row?.deliveryReason === "string") return row.deliveryReason.trim() || NO_REPORT_REASON;
  if (rowStatus === "sent") return NO_REPORT_REASON;
  const raw = String(value ?? row?.category ?? "").trim();
  return FAILURE_REASON_ALIASES.get(raw.toLowerCase()) || raw || NO_REPORT_REASON;
}

export function reportRowStatus(row, value = row?.values?.status) {
  const cellStatus = String(value ?? "").trim().toLowerCase();
  const savedStatus = String(row?.status ?? "").trim().toLowerCase();
  if (cellStatus && cellStatus !== "queued") return cellStatus;
  return savedStatus || "queued";
}

function reportReasonIsNote(row) {
  return typeof row?.deliveryReason === "string" && REPORT_REASON_STATUSES.includes(reportRowStatus(row));
}

export function normalizeReportCategoryReasons(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid category delivery reasons.");
  return Object.fromEntries(Object.entries(value).map(([key, reasons]) => {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,80}$/.test(key) || !reasons || typeof reasons !== "object" || Array.isArray(reasons)) {
      throw new Error("Invalid category delivery reasons.");
    }
    const normalized = Object.fromEntries(Object.entries(reasons).map(([status, reason]) => {
      if (!REPORT_REASON_STATUSES.includes(status) || typeof reason !== "string" || reason.trim().length > MAX_REPORT_REASON_LENGTH) {
        throw new Error(`Use up to ${MAX_REPORT_REASON_LENGTH} characters for a delivery reason.`);
      }
      return [status, reason.trim()];
    }));
    return [key, normalized];
  }));
}

/** Format a credit action (`keep` / `refund`) into `Charged` / `Refunded`. */
export function formatReportCreditStatus(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return "";
  if (["refund", "refunded", "refund credit", "refund credits"].includes(normalized)) return "Refunded";
  if (["keep", "deduct", "charged", "keep charged"].includes(normalized)) return "Charged";
  return String(value);
}

/** Format one cell in a campaign recipient report table or Excel sheet. */
export function formatReportCellValue(column, value, row) {
  const field = column?.field || column?.id;
  if (field === "status") return formatReportDeliveryStatus(reportRowStatus(row, value));
  if (field === "category") {
    if (reportRowStatus(row) === "sent" || reportReasonIsNote(row)) return NO_REPORT_REASON;
    return formatReportReason(value, row);
  }
  if (field === "billingAction") return formatReportCreditStatus(value || row?.billingAction);
  if (field === "notes") {
    const notes = String(value ?? row?.notes ?? "").trim();
    const reason = reportReasonIsNote(row) ? row.deliveryReason.trim() : "";
    return [notes, reason === NO_REPORT_REASON ? "" : reason].filter(Boolean).join("\n") || NO_REPORT_REASON;
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value ?? "";
}

export function defaultExcelColumns(columns = BASE_COLUMNS) {
  return [
    { id: EXCEL_ROW_COLUMN_ID, label: REPORT_ROW_COLUMN_LABEL, hidden: false },
    ...columns.map((column) => ({ id: column.id, label: formatReportColumnLabel(column), hidden: false })),
  ];
}

export function normalizeExcelColumns(layout, columns) {
  const defaults = defaultExcelColumns(columns);
  if (layout == null) return defaults;
  if (!Array.isArray(layout) || layout.length > MAX_EXCEL_COLUMNS) throw new Error(`A report supports up to ${MAX_EXCEL_COLUMNS} Excel columns.`);

  const labels = new Map(defaults.map(({ id, label }) => [id, label]));
  const seen = new Set();
  const result = [];
  for (const item of layout) {
    const id = item?.id;
    if (typeof id !== "string" || seen.has(id)) throw new Error("Excel columns need unique IDs.");
    seen.add(id);
    const isTextColumn = /^text:[a-zA-Z0-9-]{1,64}$/.test(id);
    if (!labels.has(id) && !isTextColumn) continue;

    const savedLabel = String(item.label ?? "").trim().slice(0, 80);
    const label = (id === "category" && savedLabel === "Delivery Reason" ? "" : savedLabel) || labels.get(id);
    if (!label) throw new Error("Enter a header for each custom Excel column.");
    const column = { id, label, hidden: item.hidden === true };
    if (isTextColumn) column.text = String(item.text ?? "").slice(0, 2000);
    result.push(column);
  }
  result.push(...defaults.filter(({ id }) => !seen.has(id)));
  if (result.length > MAX_EXCEL_COLUMNS) throw new Error(`A report supports up to ${MAX_EXCEL_COLUMNS} Excel columns.`);
  if (result.every(({ hidden }) => hidden)) throw new Error("Include at least one Excel column.");
  return result;
}

/** Build formatted headers and row matrices for report exports. */
export function buildFormattedReportTable(sheet, layout = sheet?.excelColumns) {
  const columns = sheet?.columns || [];
  const categoryTitles = sheet?.categoryTitles || {};
  const source = new Map(columns.map((column) => [column.id, column]));
  const visible = normalizeExcelColumns(layout, columns).filter(({ hidden }) => !hidden);
  const header = visible.map(({ label }) => label);
  const formatters = visible.map(({ id, text }) => {
    if (id === EXCEL_ROW_COLUMN_ID) return (row) => row?.rowNumber ?? "";
    if (text !== undefined) return () => text;
    const column = source.get(id);
    if ((column?.field || id) === "category") {
      return (row) => {
        const tabKey = row?.tabKey;
        const title = Object.hasOwn(categoryTitles, tabKey) ? categoryTitles[tabKey] : undefined;
        const savedName = String(row?.values?.[id] || row?.category || "").trim();
        // Older sheets saved the category label without a snapshot of the box titles.
        if (typeof title === "string" && title.trim()) return title.trim();
        if (Object.hasOwn(DEFAULT_REPORT_CATEGORY_TITLES, tabKey) && (!savedName || reportCategoryRole(savedName) === tabKey)) {
          return DEFAULT_REPORT_CATEGORY_TITLES[tabKey];
        }
        return savedName || NO_REPORT_REASON;
      };
    }
    return (row) => formatReportCellValue(column, row?.values?.[id], row);
  });
  const formatRow = (row) => formatters.map((format) => format(row));
  return {
    header,
    formatRow,
    rows: [header, ...(sheet?.rows || []).map(formatRow)],
  };
}

export function columnLetter(index) {
  let result = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) result = String.fromCharCode(65 + (n - 1) % 26) + result;
  return result;
}

export function normalizeColumns(input = []) {
  if (!Array.isArray(input) || input.length > 40) throw new Error("A report supports up to 40 columns.");
  const columns = input.length ? input : BASE_COLUMNS;
  const ids = new Set(), letters = new Set();
  const normalized = columns.map((column) => {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(column.id) || ["constructor", "prototype", "__proto__"].includes(column.id)) throw new Error("Invalid column ID.");
    if (ids.has(column.id) || letters.has(column.letter) || !/^[A-Z]{1,2}$/.test(column.letter)) throw new Error("Columns need unique IDs and addresses.");
    ids.add(column.id); letters.add(column.letter);
    const base = BASE_COLUMNS.find((item) => item.id === column.id);
    if (base && column.letter !== base.letter) throw new Error("Built-in column addresses cannot change.");
    if (!base && column.formula && !String(column.formula).startsWith("=")) throw new Error("Start a column formula with =.");
    return {
      id: column.id, label: String(column.label || "Untitled").trim().slice(0, 80), letter: column.letter,
      field: base?.field || "custom", width: Math.max(110, Math.min(480, Number(column.width) || 180)),
      formula: base ? "" : String(column.formula || "").slice(0, 1000),
    };
  });
  if (BASE_COLUMNS.some((column) => !ids.has(column.id))) throw new Error("Keep all five built-in report columns.");
  return normalized;
}

// A small expression parser: no eval, property access, network, or JavaScript.
export function parseFormula(source) {
  if (source.length > 1000) throw new Error("Formula too long");
  const tokens = [];
  const pattern = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Za-z_]+\$?\d*)|(<=|>=|<>|[+\-*/%=<>(),:]))/gy;
  let offset = 0;
  while (offset < source.length) {
    if (!source.slice(offset).trim()) break;
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (!match) throw new Error("Unsupported formula syntax");
    tokens.push(match[1] ? { number: Number(match[1]) } : match[2] ? { text: match[2].slice(1, -1).replace(/""/g, '"') } : match[3] ? match[3].replace(/\$/g, "").toUpperCase() : match[4]);
    offset = pattern.lastIndex;
  }
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];
  const expect = (token) => { if (take() !== token) throw new Error("Unbalanced formula"); };
  const precedence = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "+": 2, "-": 2, "*": 3, "/": 3 };
  function primary() {
    const token = take();
    let result;
    if (token === "+" || token === "-") result = { unary: token, value: primary() };
    else if (token === "(") { result = expression(0); expect(")"); }
    else if (token && typeof token === "object") result = { literal: token.number ?? token.text };
    else if (typeof token === "string" && /^[A-Z_]+\d*$/.test(token)) {
      if (peek() === "(") {
        take(); const args = [];
        if (peek() !== ")") { do { if (args.length) expect(","); args.push(expression(0)); } while (peek() === ","); }
        expect(")"); result = { fn: token, args };
      } else if (["TRUE", "FALSE"].includes(token)) result = { literal: token === "TRUE" };
      else {
        const match = /^([A-Z]{1,2})(\d+)?$/.exec(token);
        if (!match) throw new Error("Unknown reference");
        result = { col: match[1], row: match[2] ? Number(match[2]) : null };
        if (peek() === ":") { take(); const end = primary(); if (!end.col) throw new Error("Invalid range"); result = { range: [result, end] }; }
      }
    } else throw new Error("Invalid formula");
    if (peek() === "%") { take(); result = { unary: "%", value: result }; }
    return result;
  }
  function expression(min) {
    let left = primary();
    while (typeof peek() === "string" && (precedence[peek()] || 0) > min) {
      const op = take(); left = { op, left, right: expression(precedence[op]) };
    }
    return left;
  }
  const ast = expression(0);
  if (cursor !== tokens.length) throw new Error("Unexpected formula content");
  return ast;
}

const keyOf = (value) => String(value ?? "").toLowerCase();
const numeric = (value) => {
  if (typeof value === "boolean") return Number(value);
  const number = Number(value || 0);
  if (!Number.isFinite(number)) throw new Error("#VALUE!");
  return number;
};

export function createSheetEvaluator(rows, columns) {
  const byRow = new Map(rows.map((row) => [row.rowNumber, row]));
  const byLetter = new Map(columns.map((col) => [col.letter, col]));
  const cache = new Map(), visiting = new Set(), parsed = new Map(), ranges = new Map(), histograms = new Map();
  function raw(row, col) {
    if (col.field !== "custom") return row[col.field] ?? "";
    return row.cells?.[col.id] ?? (col.formula ? col.formula.replace(/\{row\}/g, String(row.rowNumber)) : "");
  }
  function cell(rowId, letter, depth = 0) {
    const key = `${letter}${rowId}`;
    if (cache.has(key)) return cache.get(key);
    if (visiting.has(key) || depth > 50) throw new Error("#CYCLE!");
    const row = byRow.get(rowId), col = byLetter.get(letter);
    if (!row || !col) throw new Error("#REF!");
    const value = raw(row, col);
    if (col.field !== "custom" || typeof value !== "string" || !value.startsWith("=")) return value;
    visiting.add(key);
    try {
      if (!parsed.has(value)) parsed.set(value, parseFormula(value.slice(1)));
      const result = evaluate(parsed.get(value), depth + 1);
      if (Array.isArray(result) || (typeof result === "number" && !Number.isFinite(result))) throw new Error("#VALUE!");
      cache.set(key, result); return result;
    } finally { visiting.delete(key); }
  }
  function range(node, depth) {
    const id = JSON.stringify(node.range);
    if (ranges.has(id)) return ranges.get(id);
    const [start, end] = node.range;
    const letters = columns.map((col) => col.letter).sort((a, b) => a.length - b.length || a.localeCompare(b));
    const first = letters.indexOf(start.col), last = letters.indexOf(end.col);
    if (first < 0 || last < first) throw new Error("#REF!");
    const values = [];
    for (const row of rows) if ((!start.row || row.rowNumber >= start.row) && (!end.row || row.rowNumber <= end.row)) {
      for (const letter of letters.slice(first, last + 1)) values.push(cell(row.rowNumber, letter, depth));
    }
    ranges.set(id, values); return values;
  }
  function evaluate(node, depth) {
    if (Object.hasOwn(node, "literal")) return node.literal;
    if (node.col) { if (!node.row) throw new Error("#REF!"); return cell(node.row, node.col, depth); }
    if (node.range) return range(node, depth);
    if (node.unary) { const n = numeric(evaluate(node.value, depth)); return node.unary === "-" ? -n : node.unary === "%" ? n / 100 : n; }
    if (node.op) {
      const a = evaluate(node.left, depth), b = evaluate(node.right, depth);
      switch (node.op) {
        case "=": return keyOf(a) === keyOf(b); case "<>": return keyOf(a) !== keyOf(b);
        case "<": return a < b; case ">": return a > b; case "<=": return a <= b; case ">=": return a >= b;
        case "+": return numeric(a) + numeric(b); case "-": return numeric(a) - numeric(b);
        case "*": return numeric(a) * numeric(b); case "/": if (!numeric(b)) throw new Error("#DIV/0!"); return numeric(a) / numeric(b);
      }
    }
    if (node.fn === "IF") return evaluate(node.args[evaluate(node.args[0], depth) ? 1 : 2] || { literal: "" }, depth);
    if (["COUNTIF", "SUMIF"].includes(node.fn)) {
      const values = evaluate(node.args[0], depth);
      if (!Array.isArray(values)) throw new Error("#VALUE!");
      const criterion = evaluate(node.args[1], depth);
      const rangeId = JSON.stringify(node.args[0]);
      if (node.fn === "COUNTIF" && !/^[<>=]|[?*]/.test(String(criterion))) {
        if (!histograms.has(rangeId)) {
          const histogram = new Map();
          for (const value of values) histogram.set(keyOf(value), (histogram.get(keyOf(value)) || 0) + 1);
          histograms.set(rangeId, histogram);
        }
        return histograms.get(rangeId).get(keyOf(criterion)) || 0;
      }
      const sums = node.fn === "SUMIF" && node.args[2] ? evaluate(node.args[2], depth) : values;
      if (!Array.isArray(sums) || sums.length !== values.length) throw new Error("#VALUE!");
      const compare = /^(<=|>=|<>|<|>|=)(.*)$/.exec(String(criterion));
      const matches = (value) => {
        if (!compare) return keyOf(value) === keyOf(criterion);
        const rhs = compare[2] === "" || Number.isNaN(Number(compare[2])) ? compare[2] : Number(compare[2]);
        switch (compare[1]) { case ">": return value > rhs; case "<": return value < rhs; case ">=": return value >= rhs; case "<=": return value <= rhs; case "<>": return keyOf(value) !== keyOf(rhs); default: return keyOf(value) === keyOf(rhs); }
      };
      return values.reduce((sum, value, index) => sum + (matches(value) ? node.fn === "COUNTIF" ? 1 : numeric(sums[index]) : 0), 0);
    }
    const args = node.args.map((arg) => evaluate(arg, depth));
    const values = args.flat();
    switch (node.fn) {
      case "SUM": return values.reduce((sum, value) => sum + (Number.isFinite(Number(value)) ? Number(value) : 0), 0);
      case "COUNT": return values.filter((value) => value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value))).length;
      case "COUNTA": return values.filter((value) => value !== "" && value != null).length;
      case "AND": return values.every(Boolean); case "OR": return values.some(Boolean);
      case "LEN": return String(args[0] ?? "").length;
      case "TRIM": return String(args[0] ?? "").trim().replace(/\s+/g, " ");
      case "SUBSTITUTE": if (!String(args[1] ?? "")) return String(args[0] ?? ""); return String(args[0] ?? "").split(String(args[1])).join(String(args[2] ?? ""));
      case "ROUND": { const factor = 10 ** Math.max(-10, Math.min(10, numeric(args[1]))); return Math.round(numeric(args[0]) * factor) / factor; }
      default: throw new Error("#NAME?");
    }
  }
  return {
    raw,
    get(row, col) {
      try { return cell(row.rowNumber, col.letter); }
      catch (error) { return /^#[A-Z/0-9]+[!?]$/.test(error.message) ? error.message : "#ERROR!"; }
    },
  };
}

export function normalizeDuplicateRows(entries, duplicateDefaults = {}) {
  const phone = (row) => String(row.phoneNumber || "").replace(/\D/g, "");
  const { tabKey: duplicateKey = "duplicate", firstTabKey = "delivered" } = duplicateDefaults;
  const duplicateStatus = REPORT_DELIVERY_STATUSES.includes(duplicateDefaults.status) ? duplicateDefaults.status : undefined;
  const duplicateBilling = duplicateDefaults.billingAction === "keep" || duplicateDefaults.billingAction === "refund" ? duplicateDefaults.billingAction : "refund";
  const duplicateCategory = duplicateDefaults.category || "Duplicate number";
  const totals = new Map();
  for (const row of entries) totals.set(phone(row), (totals.get(phone(row)) || 0) + 1);
  const firstRows = new Map();
  const updates = new Map();
  for (const row of [...entries].sort((a, b) => a.rowNumber - b.rowNumber)) {
    const key = phone(row);
    if (!key || totals.get(key) < 2) continue;
    const previous = firstRows.get(key);
    if (previous === undefined) {
      firstRows.set(key, row.rowNumber);
      if (duplicateKey && (row.tabKey === duplicateKey || row.classification === duplicateKey)) {
        updates.set(row, { ...row, tabKey: firstTabKey ?? "all", classification: firstTabKey ?? "all", category: firstTabKey ? "Delivered" : "All", status: "delivered", billingAction: "keep", isDuplicate: false, notes: String(row.notes || "").replace(/Already listed in row \d+\./g, "").trim() });
      }
      continue;
    }
    const note = `Already listed in row ${previous}.`;
    const existingNotes = String(row.notes || "").replace(/Already listed in row \d+\./g, "").trim();
    const notes = existingNotes ? `${existingNotes}\n${note}` : note;
    if (duplicateKey === null || (row.duplicateCategoryOverride === true && row.tabKey && row.tabKey !== duplicateKey)) {
      updates.set(row, { ...row, isDuplicate: true, notes });
      continue;
    }
    const savedStatus = row.tabKey === duplicateKey && REPORT_DELIVERY_STATUSES.includes(row.status) ? row.status : "failed";
    updates.set(row, { ...row, tabKey: duplicateKey, classification: duplicateKey, category: duplicateCategory, status: duplicateStatus ?? savedStatus, billingAction: duplicateBilling, isDuplicate: true, notes });
  }
  return entries.map((row) => updates.get(row) || row);
}

export function normalizeCampaignReportDuplicates(entries, campaign) {
  const { duplicate, delivered } = reportCategoryRoles(campaign.customRecipientTabs, campaign.recipientCategoryLabels);
  return normalizeDuplicateRows(entries, {
    tabKey: duplicate?.key ?? null,
    firstTabKey: delivered?.key ?? null,
    category: duplicate?.label === DEFAULT_REPORT_CATEGORY_LABELS.duplicate ? undefined : duplicate?.label,
  });
}

export function shouldMaskReportNumbers(campaign) {
  if (typeof campaign.maskReportNumbers === "boolean") return campaign.maskReportNumbers;
  // Older reports published without a saved preference used masking.
  return Boolean(campaign.publishedSpreadsheet?.publishedAt || campaign.recipientReport?.uploadedAt);
}

export function maskReportPhoneNumber(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const digitsOnly = raw.replace(/\D/g, "");
  if (digitsOnly.length < raw.length && !/^[+\d\s()-]+$/.test(raw)) {
    if (raw.length <= 2) return "X".repeat(raw.length);
    if (raw.length <= 4) return `${raw[0]}${"X".repeat(raw.length - 2)}${raw.slice(-1)}`;
    return `${raw.slice(0, 2)}${"X".repeat(raw.length - 4)}${raw.slice(-2)}`;
  }
  const total = digitsOnly.length || raw.length;
  if (total <= 2) return "X".repeat(raw.length);
  const prefixCount = digitsOnly.length === 12 && digitsOnly.startsWith("91") ? 4 : total <= 4 ? 1 : 2;
  const suffixCount = total <= 4 ? 1 : 2;
  if (raw === digitsOnly || digitsOnly.length === 0) {
    return `${raw.slice(0, prefixCount)}${"X".repeat(Math.max(0, raw.length - prefixCount - suffixCount))}${raw.slice(-suffixCount)}`;
  }
  let seen = 0;
  return Array.from(raw, (ch) => {
    if (!/\d/.test(ch)) return ch;
    const index = seen++;
    return index < prefixCount || index >= digitsOnly.length - suffixCount ? ch : "X";
  }).join("");
}

export function maskSheetPhoneNumbers(sheet) {
  if (!sheet || !Array.isArray(sheet.rows)) return sheet;
  const phoneColumnIds = (sheet.columns || [])
    .filter((column) => column.field === "phoneNumber")
    .map((column) => column.id);
  return {
    ...sheet,
    rows: sheet.rows.map((row) => {
      const maskedPhone = maskReportPhoneNumber(row.phoneNumber);
      const nextValues = row.values ? { ...row.values } : undefined;
      if (nextValues) {
        for (const colId of phoneColumnIds) {
          nextValues[colId] = maskReportPhoneNumber(nextValues[colId] ?? row.phoneNumber);
        }
      }
      return {
        ...row,
        phoneNumber: maskedPhone,
        ...(nextValues ? { values: nextValues } : {}),
      };
    }),
  };
}

export function buildPublishedSheet(entries, inputColumns, categoryReasons) {
  const columns = normalizeColumns(inputColumns);
  const evaluator = createSheetEvaluator(entries, columns);
  const rows = entries.map((entry) => {
    const values = Object.fromEntries(columns.map((column) => [column.id, evaluator.get(entry, column)]));
    for (const value of Object.values(values)) if (typeof value === "string" && /^#(?:ERROR|REF|CYCLE|NAME|VALUE|DIV\/0)[!?]$/.test(value)) throw new Error(`Fix formula errors before publishing (All index ${entry.rowNumber}).`);
    const deliveryReason = categoryReasons?.[entry.tabKey]?.[entry.status];
    return {
      rowNumber: entry.rowNumber, phoneNumber: entry.phoneNumber, status: entry.status,
      category: entry.category, billingAction: entry.billingAction, tabKey: entry.tabKey,
      ...(typeof deliveryReason === "string" ? { deliveryReason } : {}),
      notes: entry.notes || "", values,
    };
  });
  return { columns: columns.map(({ formula, ...column }) => column), rows };
}
