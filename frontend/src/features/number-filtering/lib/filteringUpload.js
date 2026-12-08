import { MAX_FILTERING_ROWS } from "../../../../../shared/numberFiltering.js";

const maxFileBytes = 10 * 1024 * 1024;
const phoneHeader = /^(?:(?:phone|mobile|whatsapp|cell|contact|telephone|tel|recipient)(?:number|numbers|no)?|numbers?|msisdn)$/i;

function readText(bytes) {
  const [first, second] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  const encoding = first === 0xff && second === 0xfe ? "utf-16le"
    : first === 0xfe && second === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

async function readExcel(bytes) {
  const { read, utils } = await import("xlsx");
  const rowLimit = MAX_FILTERING_ROWS + 2;
  const workbook = read(bytes, { sheets: 0, sheetRows: rowLimit, cellFormula: false, cellHTML: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.["!ref"]) return "";

  const range = utils.decode_range(sheet["!ref"]);
  if (sheet["!fullref"] && utils.decode_range(sheet["!fullref"]).e.r >= rowLimit) return null;

  let column = utils.encode_col(range.s.c);
  let firstRow = range.s.r;
  for (let index = range.s.c; index <= range.e.c; index++) {
    const candidate = utils.encode_col(index);
    const label = sheet[`${candidate}${firstRow + 1}`]?.v;
    if (typeof label === "string" && phoneHeader.test(label.replace(/[\s_.-]+/g, ""))) {
      column = candidate;
      firstRow++;
      break;
    }
  }
  const numbers = [];
  for (let row = firstRow; row <= range.e.r; row++) {
    const cell = sheet[`${column}${row + 1}`];
    if (!cell) continue;
    // Use the raw integer for scientific notation and preserve zero-padded phone formats.
    const displayNumber = Number.isSafeInteger(cell.v) && /^\d{10,12}$/.test(cell.w ?? "") && Number(cell.w) === cell.v;
    const value = displayNumber ? cell.w : cell.t === "e" ? "Invalid Excel value" : cell.v;
    const text = String(value ?? "").trim().replace(/\r\n?|\n/g, " ");
    if (text) numbers.push(text);
  }
  return numbers.join("\n");
}

export async function readFilteringUpload(file) {
  if (!/\.(xlsx|xls|txt)$/i.test(file.name)) throw new Error("Choose an Excel (.xlsx or .xls) or TXT file.");
  if (file.size > maxFileBytes) throw new Error("Choose a file up to 10 MB.");
  if (!file.size) throw new Error("The file is empty.");

  let numbers;
  try {
    const bytes = await file.arrayBuffer();
    numbers = /\.txt$/i.test(file.name) ? readText(bytes) : await readExcel(bytes);
  } catch {
    throw new Error("Couldn't read the file. Open it in Excel or a text editor and save a new copy.");
  }
  if (numbers === null) throw new Error(`Use up to ${MAX_FILTERING_ROWS.toLocaleString("en-US")} rows on the first worksheet.`);
  if (!numbers.trim()) throw new Error("The file contains no phone numbers.");
  return numbers;
}
