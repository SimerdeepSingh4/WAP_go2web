import { Navigate, useNavigate, useParams } from "react-router";
import { ReportEditorSkeleton } from "@/components/ui/page-skeletons";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { QueryState } from "@/features/dashboard/components/shared";
import FilteringReference from "../components/FilteringReference";
import FilteringResultEditor from "../components/FilteringResultEditor";
import FilteringStatusBadge from "../components/FilteringStatusBadge";
import { useFilteringRequest } from "../hooks/useNumberFiltering";
import "../number-filtering.css";

export default function CreateFilteringReportPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canReview = user?.role === "Super Admin" && !user.isPreview;
  const query = useFilteringRequest(canReview ? id : undefined);
  const request = query.data?.data;
  const requestPath = `/admin/number-filtering/${id}`;

  if (!canReview) return <Navigate to={requestPath} replace />;

  return (
    <QueryState query={query} skeleton={<ReportEditorSkeleton />}>
      {request && (
        <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-5 pb-6">
          <header className="space-y-2">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{request.publishedAt ? "Edit report" : "Create report"}</h1>
            <div className="flex flex-wrap items-center gap-2.5">
              <FilteringReference request={request} />
              <FilteringStatusBadge status={request.status} />
            </div>
          </header>
          <FilteringResultEditor
            key={`${user.id || user._id}:${id}`}
            request={request}
            onPublished={() => navigate(`${requestPath}#published-results`, { replace: true })}
          />
        </div>
      )}
    </QueryState>
  );
}
