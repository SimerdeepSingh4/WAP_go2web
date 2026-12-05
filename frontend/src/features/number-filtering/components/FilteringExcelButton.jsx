import { useMutation } from "@tanstack/react-query";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { downloadReportWorkbook } from "@/features/campaigns/lib/downloadReportWorkbook";
import { numberFilteringApi } from "../services/numberFiltering.api";

export default function FilteringExcelButton({ id, draft, filters, disabled }) {
  const download = useMutation({
    mutationFn: async () => downloadReportWorkbook(await numberFilteringApi.report(id, draft, filters)),
    onError: async (error) => {
      let message = error.message;
      try {
        const response = await error.response?.data?.text?.();
        if (response) message = JSON.parse(response).message || message;
      } catch { /* Use the request error when there is no JSON response. */ }
      toast.add({ title: "Excel download failed", description: message, type: "error" });
    },
  });

  return (
    <Button type="button" variant="outline" size="sm" readOnlySafe={!draft} disabled={disabled || download.isPending} onClick={() => download.mutate()}>
      {download.isPending ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}
      {download.isPending ? "Downloading…" : filters ? "Download filtered Excel" : "Download Excel"}
    </Button>
  );
}
