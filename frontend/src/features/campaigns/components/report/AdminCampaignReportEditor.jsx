import CampaignReference from "@/features/campaigns/components/CampaignReference";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Loader2, Pencil } from "lucide-react";
import api from "@/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import UserAvatar from "@/features/accounts/components/UserAvatar";
import { dateTime, number, ownerName } from "@/lib/format";
import { normalizeExcelColumns, shouldMaskReportNumbers } from "@campaign-sheet";
import { buildCampaignReportPreview, countMissingFailureReasons, summarizeReportOutcomes } from "../../lib/reportPreview";
import PublishedSpreadsheetReport from "./PublishedSpreadsheetReport";
import FailedCampaignReport from "./FailedCampaignReport";

export default function AdminCampaignReportEditor({ campaign, base, isRefreshing, canRepublish = false }) {
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishedRevision, setPublishedRevision] = useState(null);
  const preview = useMemo(() => {
    try { return { campaign: buildCampaignReportPreview(campaign) }; }
    catch (error) { return { error: error.message }; }
  }, [campaign]);
  const sheet = preview.campaign?.publishedSpreadsheet;
  const publishedRows = campaign.publishedSpreadsheet?.rows;
  const outcomes = useMemo(() => (
    sheet && campaign.status !== "failed" ? summarizeReportOutcomes(sheet.rows, publishedRows) : []
  ), [sheet, campaign.status, publishedRows]);
  const creditDelta = (sheet?.summary.creditsRefunded || 0) - (campaign.refundAccounting?.settled ?? campaign.campaignSummary?.creditsRefunded ?? 0);
  const missingFailureReason = campaign.status === "failed" && !sheet?.notes?.trim();
  const missingRecipientReasons = useMemo(() => (
    sheet && campaign.status !== "failed" ? countMissingFailureReasons(sheet.rows) : 0
  ), [sheet, campaign.status]);
  const recipientReasonWarning = missingRecipientReasons === 1
    ? "1 failed recipient is missing a note. You can add it in Edit report or publish as is."
    : `${number(missingRecipientReasons)} failed recipients are missing a note. You can add it in Edit report or publish as is.`;
  const publishedAt = campaign.publishedSpreadsheet?.publishedAt;
  const justPublished = publishedRevision === (campaign.spreadsheetRevision || 0);
  const publishLabel = canRepublish ? "Republish report" : "Publish report";
  const excelHeaders = sheet && (campaign.excelColumns || (canRepublish && campaign.publishedSpreadsheet?.excelColumns))
    ? normalizeExcelColumns(campaign.excelColumns, sheet.columns).filter(({ hidden }) => !hidden).map(({ label }) => label)
    : [];
  const publish = useMutation({
    mutationFn: async () => {
      const response = await api.put(`/campaigns/${campaign._id}/recipients-management`, {
        entries: campaign.recipientEntries,
        spreadsheetColumns: campaign.spreadsheetColumns,
        spreadsheetRevision: campaign.spreadsheetRevision || 0,
        customTabs: campaign.customRecipientTabs,
        recipientCategoryLabels: campaign.recipientCategoryLabels,
        recipientCategoryReasons: campaign.recipientCategoryReasons,
        reportNotes: sheet.notes,
        maskReportNumbers: shouldMaskReportNumbers(campaign),
        saveMode: "publish",
        status: campaign.status === "failed" ? "failed" : "completed",
      });
      return response.data.data;
    },
    onSuccess: (saved) => {
      setConfirmOpen(false);
      setPublishedRevision(saved.spreadsheetRevision);
      queryClient.setQueryData(["campaign-report", campaign._id], saved);
      queryClient.setQueryData(["campaign-detail", campaign._id], saved);
      queryClient.setQueryData(["campaign-editor", campaign._id], saved);
      queryClient.invalidateQueries({ queryKey: ["campaign-report", campaign._id] });
      queryClient.invalidateQueries({ queryKey: ["campaign-detail", campaign._id] });
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["admin-campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      toast.add({ title: "Report published", description: "The campaign owner can now view this report.", type: "success" });
    },
    onError: (error) => {
      setConfirmOpen(false);
      toast.add({ title: error.response?.data?.message || error.message || "Could not publish the report.", type: "error" });
    },
  });

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl space-y-5 pb-6">
      <Link to={`${base}/campaigns/${campaign._id}`} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> Back to campaign</Link>
      <header data-tour="report-review-header" className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <p className="text-xs text-muted-foreground">Review report</p>
          <h1 className="break-words text-xl font-semibold tracking-tight">{campaign.campaignTitle}</h1><CampaignReference campaign={campaign} />
          <p className="inline-flex items-center gap-2 text-xs text-muted-foreground"><UserAvatar user={campaign.userId} className="size-7" />{ownerName(campaign.userId)}{publishedAt ? ` | Last published ${dateTime(publishedAt)}` : " | Not published"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" nativeButton={false} render={<Link to={`${base}/campaigns/${campaign._id}/report/create`} />}><Pencil className="size-3.5" /> Edit report</Button>
          {justPublished || (publishedAt && !canRepublish) ? (
            <Button variant="outline" size="sm" disabled className="gap-1.5 opacity-80 cursor-default">
              <CheckCircle2 className="size-3.5 text-emerald-600" />
              Report published
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={() => setConfirmOpen(true)} disabled={publish.isPending || isRefreshing || !sheet?.rows.length || missingFailureReason}>
              {publish.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
              {publishLabel}
            </Button>
          )}
        </div>
      </header>
      <div data-tour="report-credit-preview" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-4 py-3 text-xs">
        <div className="space-y-1"><p className="font-medium">Campaign owner preview</p><p className="text-[11px] text-muted-foreground">Saved campaign changes appear below. The owner sees this report as a read-only table after publication.</p></div>
        <span className="text-[11px] text-muted-foreground">{creditDelta > 0 ? `${number(creditDelta)} credits to refund` : creditDelta < 0 ? `${number(Math.abs(creditDelta))} credits to deduct` : "No credit adjustment"}</span>
      </div>
      {excelHeaders.length > 0 && <section className="space-y-1 rounded-lg border border-border px-4 py-3 text-xs"><h2 className="font-medium">Excel columns</h2><p className="break-words text-muted-foreground">{excelHeaders.join(" · ")}</p></section>}
      {outcomes.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border bg-card px-4 py-3" aria-labelledby="report-outcomes-title">
          <h2 id="report-outcomes-title" className="text-sm font-medium">{publishedRows?.length ? "Changes to recipient outcomes" : "Recipient outcomes"}</h2>
          <ul className="space-y-2 text-xs leading-5 text-muted-foreground">
            {outcomes.map(({ status, credit, reason, count }) => (
              <li key={JSON.stringify([status, credit, reason])} className="break-words">
                {number(count)} {count === 1 ? "recipient will" : "recipients will"} be shown as <strong className="font-medium text-foreground">{status}</strong> and marked <strong className="font-medium text-foreground">{credit}</strong>.
                {reason && <span className="ml-1">Details shown as “{reason}”</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {missingFailureReason && <p role="alert" className="text-xs text-destructive">Add a failure reason in Edit report before publishing.</p>}
      {missingRecipientReasons > 0 && <p role="alert" className="rounded-lg border border-amber-300 px-4 py-3 text-xs text-amber-800 dark:border-amber-900 dark:text-amber-300">{recipientReasonWarning}</p>}
      <div data-tour="report-owner-preview">{preview.error ? <div role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive">{preview.error} Use Edit report to correct the data.</div> : campaign.status === "failed" ? <FailedCampaignReport campaign={preview.campaign} base={base} embedded /> : <PublishedSpreadsheetReport campaign={preview.campaign} base={base} embedded />}</div>
      <Dialog open={confirmOpen} onOpenChange={(open) => !publish.isPending && setConfirmOpen(open)}>
        <DialogContent className="gap-5 rounded-2xl p-5 sm:max-w-sm">
          <DialogHeader className="gap-1.5 pr-6"><DialogTitle>{canRepublish ? "Republish this report?" : "Publish this report?"}</DialogTitle><DialogDescription className="text-xs leading-5">{canRepublish ? "The updated report and Excel file will be available to the campaign owner." : campaign.status === "failed" ? "This report will be visible to its owner. The campaign will stay failed with a full credit refund." : "The campaign will be completed and this report will be visible to its owner."}</DialogDescription></DialogHeader>
          <dl className="space-y-3 rounded-lg bg-muted/30 p-3 text-xs">
            <div className="flex justify-between gap-3"><dt>Recipients</dt><dd className="font-medium tabular-nums">{number(sheet?.rows.length || 0)}</dd></div>
            <div className="flex justify-between gap-3"><dt>Credit adjustment</dt><dd className="font-medium tabular-nums">{creditDelta > 0 ? `Refund ${number(creditDelta)}` : creditDelta < 0 ? `Deduct ${number(Math.abs(creditDelta))}` : "0"} credits</dd></div>
          </dl>
          <DialogFooter className="m-0 flex-row justify-end rounded-none border-0 bg-transparent p-0"><Button variant="ghost" size="sm" onClick={() => setConfirmOpen(false)} disabled={publish.isPending}>Cancel</Button><Button size="sm" onClick={() => publish.mutate()} disabled={publish.isPending || isRefreshing || missingFailureReason}>{publish.isPending && <Loader2 className="size-3.5 animate-spin" />}{publishLabel}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
