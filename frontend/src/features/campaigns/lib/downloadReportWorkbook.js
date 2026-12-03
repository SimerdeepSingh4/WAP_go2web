export function downloadReportWorkbook({ data, headers }) {
  const disposition = headers["content-disposition"] || "";
  const encodedName = disposition.match(/(?:^|;\s*)filename\*=UTF-8''([^;]+)/i)?.[1];
  const filename = encodedName
    ? decodeURIComponent(encodedName)
    : disposition.match(/(?:^|;\s*)filename="([^"]+)"/i)?.[1];
  const url = URL.createObjectURL(data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename || "campaign-report.xlsx";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
