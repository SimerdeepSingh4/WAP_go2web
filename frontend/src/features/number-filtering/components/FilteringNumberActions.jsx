import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export default function FilteringNumberActions({ numbers, fileName, csvRows, copyLabel = "Copy", compact = false }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(numbers);
      toast.add({ title: "Numbers copied", type: "success" });
    } catch {
      toast.add({ title: "Couldn’t copy the numbers", type: "error" });
    }
  }

  function download() {
    const contents = csvRows
      ? ["Submitted row,Phone number", ...csvRows.map(row => `${row.rowNumber},${row.phoneNumber}`), ""].join("\r\n")
      : `${numbers}\n`;
    const type = csvRows ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8";
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant={compact ? "ghost" : "outline"} size={compact ? "xs" : "sm"} readOnlySafe disabled={!numbers} onClick={copy}>
        <Copy aria-hidden="true" className={compact ? "size-3" : undefined} />{copyLabel}
      </Button>
      {fileName && <Button type="button" variant="outline" size="sm" readOnlySafe disabled={!numbers} onClick={download}>
        <Download aria-hidden="true" />{csvRows ? "Download CSV" : "Download TXT"}
      </Button>}
    </div>
  );
}
