import { useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/api/client";
import { StatusBadge } from "@/features/dashboard/components/shared";
import { hasReportDraft, published } from "@/lib/format";
import CampaignCategoryCards from "../components/detail/CampaignCategoryCards";
import ReportLoadError from "../components/report/ReportLoadError";
import FailedCampaignReportEditor from "../components/report/FailedCampaignReportEditor";
import { ReportEditorSkeleton } from "@/components/ui/page-skeletons";

export default function CreateCampaignReportPage() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["campaign-editor", id],
    queryFn: async () => (await api.get(`/campaigns/${id}`, { params: { view: "editor" } })).data.data,
    initialData: () => queryClient.getQueryData(["campaign-report", id]) || queryClient.getQueryData(["campaign-detail", id]),
    initialDataUpdatedAt: () => (
      queryClient.getQueryState(["campaign-report", id])?.dataUpdatedAt
      || queryClient.getQueryState(["campaign-detail", id])?.dataUpdatedAt
    ),
    staleTime: 10_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
  });
  if (query.isError && !query.data) return <ReportLoadError error={query.error} base="/admin" onRetry={() => query.refetch()} isRetrying={query.isFetching} />;
  if (query.isPending) return <ReportEditorSkeleton />;
  const campaign = query.data;
  if (!campaign) return <ReportLoadError base="/admin" onRetry={() => query.refetch()} isRetrying={query.isFetching} />;
  const isPublished = published(campaign);
  const hasDraft = hasReportDraft(campaign);
  const isFailed = campaign.status === "failed";
  const heading = isFailed
    ? (isPublished ? "Edit failure report" : hasDraft ? "Edit failure draft" : "Create failure report")
    : (isPublished ? "Edit report" : hasDraft ? "Edit draft report" : "Create report");
  const subtitle = isFailed
    ? (isPublished
        ? "Update the failure explanation and review changes before republishing."
        : "Review the original contacts and explain the failure before publishing.")
    : (isPublished
        ? "Adjust recipient categories and review changes before republishing."
        : "Organize recipients, then save and review the report before publishing.");

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-5 pb-6">
      <header className="space-y-4">
        <div className="space-y-2">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{heading}</h1>
          <div className="flex flex-wrap items-center gap-2.5"><p className="min-w-0 break-words text-sm font-medium">{campaign.campaignTitle}</p><StatusBadge status={campaign.status} /></div>
          <p className="text-xs leading-5 text-muted-foreground">{subtitle}</p>
        </div>
      </header>
      {campaign.status === "failed" ? <FailedCampaignReportEditor key={`${campaign._id}:${campaign.spreadsheetRevision || 0}`} campaign={campaign} /> : <CampaignCategoryCards key={`${campaign._id}:${campaign.spreadsheetRevision || 0}`} campaign={campaign} />}
    </div>
  );
}
