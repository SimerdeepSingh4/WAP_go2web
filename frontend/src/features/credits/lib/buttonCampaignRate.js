export function formatButtonRateInr(paisa) {
  if (paisa == null) return "";
  return `${Math.floor(paisa / 100)}.${String(paisa % 100).padStart(2, "0")}`;
}

export function parseButtonRateInr(input) {
  const value = input.trim();
  if (!value) return null;
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return NaN;
  const [rupees, paise = ""] = value.split(".");
  return Number(rupees + paise.padEnd(2, "0"));
}
