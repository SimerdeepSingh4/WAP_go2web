import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useAuth } from "@/features/auth/hooks/useAuth";
import api from "@/api/client";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { QueryState, StatusBadge } from "@/features/dashboard/components/shared";
import { DetailSkeleton } from "@/components/ui/page-skeletons";
import { dateTime, number, ownerName, published } from "@/lib/format";
import { CampaignMessage, CampaignMedia, CampaignRecipients } from "./CampaignContent";
import UserAvatar from "@/features/accounts/components/UserAvatar";

export default function ReadOnlyCampaignDetail({ id, onClose }) {
  const { user } = useAuth();
  const query = useQuery({ queryKey: [user?.role === "Reseller" ? "reseller" : "user", user?.id || user?._id, "campaign", { id }], queryFn: async ({ signal }) => (await api.get(`/campaigns/${id}`, { signal })).data, enabled: Boolean(id && user) });
  const campaign = query.data?.data;
  async function downloadReport() {
    let url;
    let anchor;
    try {
      const response = await api.get(`/campaigns/${id}/recipient-report`, { responseType: "blob" });
      url = URL.createObjectURL(response.data);
      anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${String(campaign?.campaignTitle || "campaign").replace(/[^a-z0-9_-]+/gi, "-")}-report.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
    } catch (error) {
      toast.add({ title: "Report download failed", description: error.message, type: "error" });
    } finally {
      anchor?.remove();
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  return <Sheet open onOpenChange={open => { if (!open) onClose(); }}><SheetContent className="detail-sheet-wide">
    <SheetHeader><SheetTitle className="break-words">{campaign?.campaignTitle || "Campaign details"}</SheetTitle><SheetDescription>Submission details and published results.</SheetDescription></SheetHeader>
    <div className="detail-sheet-body space-y-6"><QueryState query={query} skeleton={<DetailSkeleton />}>{campaign && <>
      <div className="flex flex-wrap justify-between gap-3"><StatusBadge status={campaign.status} /><span className="inline-flex items-center gap-2 text-sm text-muted-foreground"><UserAvatar user={campaign.userId} className="size-8" />{ownerName(campaign.userId)}</span></div>
      <dl className="dashboard-details">{[["Recipients", number(campaign.totalRecipients)], ["Submitted", dateTime(campaign.createdAt)], ["Requested schedule", campaign.schedule === "later" ? dateTime(campaign.scheduledTime) : "As soon as approved"]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <section><h2 className="mb-3 font-medium">Message</h2><CampaignMessage content={campaign.messageBody || campaign.templateId?.body} /><CampaignMedia campaign={campaign} /></section>
      <CampaignRecipients campaign={campaign} />
      <section><h2 className="mb-3 font-medium">Reported results</h2>{published(campaign) ? <><dl className="dashboard-details">{["sent", "delivered", "read", "failed"].map(key => <div key={key}><dt className="capitalize">{key}</dt><dd>{number(campaign.campaignSummary[key])}</dd></div>)}</dl><p className="mt-3 text-xs text-muted-foreground">Published {dateTime(campaign.campaignSummary.reportedAt)}</p>{campaign.campaignSummary.adminNotes && <p className="mt-3 whitespace-pre-wrap break-words text-sm">{campaign.campaignSummary.adminNotes}</p>}</> : <p className="dashboard-note">No results have been published yet.</p>}</section>
      <section className="border-t pt-5"><h2 className="mb-3 font-medium">Number-by-number report</h2>{campaign.recipientReport?.uploadedAt ? <><p className="mb-3 text-xs text-muted-foreground">Published {dateTime(campaign.recipientReport.uploadedAt)}. Excel includes the ordered number/status list, numbers grouped by status, and Admin delivery totals.</p><Button size="sm" onClick={downloadReport}><Download className="size-4" />Download Excel report</Button></> : <p className="dashboard-note">The detailed number report has not been published yet.</p>}</section>
      <p className="text-sm text-muted-foreground">Campaign approval and status changes are managed by the super admin.</p>
    </>}</QueryState></div>
  </SheetContent></Sheet>;
}
