import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowLeft, ListChecks, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { SectionCard } from "@/features/campaigns/components/create/CampaignDetailsSection";
import OriginalUploadPreview from "@/features/campaigns/components/report/OriginalUploadPreview";
import { PageHeading, QueryState } from "@/features/dashboard/components/shared";
import { DetailSkeleton } from "@/components/ui/page-skeletons";
import { dateTime } from "@/lib/format";
import FilteringNumberActions from "../components/FilteringNumberActions";
import FilteringPublishedResults from "../components/FilteringPublishedResults";
import FilteringReference from "../components/FilteringReference";
import FilteringResultEditor from "../components/FilteringResultEditor";
import FilteringStatusBadge from "../components/FilteringStatusBadge";
import { useFilteringRequest } from "../hooks/useNumberFiltering";

export default function NumberFilteringDetail({ id, base, admin }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const query = useFilteringRequest(id);
  const request = query.data?.data;
  const canReview = admin && user?.role === "Super Admin" && !user?.isPreview;
  const [isEditing, setIsEditing] = useState(false);
  const requestedAt = request && dateTime(request.createdAt).replace(",", "").replace(/\s(?:am|pm)$/i, "");
  const showEditor = request && canReview && (!request.publishedAt || isEditing);
  const originalUpload = request && (
    <OriginalUploadPreview numbers={request.submittedNumbers} count={request.submittedRowCount} actions={request.submittedNumbers && (
      <FilteringNumberActions numbers={request.submittedNumbers} fileName={`filtering-${request.id}-submitted.txt`} />
    )} />
  );

  return (
    <>
      <PageHeading
        title={
          <div className="flex flex-wrap items-center gap-2.5">
            <span>Filtering request</span>
            {request && <FilteringReference request={request} compact />}
          </div>
        }
        description={request && (
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="wrap-anywhere">
              {admin ? <>Requested by <span className="font-medium text-foreground">{request.owner?.username || "Unavailable account"}</span> at</> : "Requested"}{" "}
              <time dateTime={request.createdAt}>{requestedAt}</time>
            </span>
            <FilteringStatusBadge status={request.status} />
          </span>
        )}
        action={<Button nativeButton={false} readOnlySafe variant="outline" render={<Link to={`${base}/number-filtering`} />}><ArrowLeft />All requests</Button>}
      />
      <QueryState query={query} skeleton={<DetailSkeleton />}>
        {request && (
          <div className="min-w-0 space-y-5">
            {showEditor && (
              <FilteringResultEditor
                key={`${user.id || user._id}:${id}`}
                request={request}
                originalUpload={originalUpload}
                onCancel={request.publishedAt ? () => setIsEditing(false) : undefined}
                onPublished={() => { setIsEditing(false); navigate("#published-results", { replace: true }); }}
              />
            )}
            {request.publishedAt && !isEditing && (
              <FilteringPublishedResults
                request={request}
                onEdit={canReview ? () => setIsEditing(true) : undefined}
              />
            )}
            {!canReview && !request.publishedAt && (
              <SectionCard icon={ListChecks} title="Filtering results">
                <div className="space-y-3">
                  {request.status !== "CLOSED" && (
                    <div className="flex items-center gap-2.5 p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs font-medium">
                      <Clock className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>It will take 30-45 minutes to complete and report will be generated and visible to you after that.</span>
                    </div>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {request.status === "CLOSED" ? "This request closed without published results." : "Results will appear here after your admin publishes them."}
                  </p>
                </div>
              </SectionCard>
            )}
            {!showEditor && originalUpload}
          </div>
        )}
      </QueryState>
    </>
  );
}
