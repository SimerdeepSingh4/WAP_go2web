import { Skeleton } from "./skeleton";

/**
 * Metric Cards Skeleton (e.g. Total campaigns, Active resellers, Wallet balance)
 */
export function MetricCardsSkeleton({ count = 4, className = "" }) {
  return (
    <div
      role="status"
      aria-label="Loading overview metrics"
      className={`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 ${className}`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-border/70 bg-card p-4 space-y-3 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="size-8 rounded-lg" />
          </div>
          <Skeleton className="h-7 w-28" />
          <Skeleton className="h-3 w-36" />
        </div>
      ))}
    </div>
  );
}

/**
 * Data Table Skeleton with search/filter bar and realistic row structure
 */
export function TableSkeleton({ rows = 6, showFilters = true, className = "" }) {
  return (
    <div
      role="status"
      aria-label="Loading table data"
      className={`space-y-4 ${className}`}
    >
      {showFilters && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 max-w-sm">
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-24 rounded-lg" />
            <Skeleton className="h-9 w-28 rounded-lg" />
          </div>
        </div>
      )}

      <div className="rounded-xl border border-border/70 bg-card overflow-hidden shadow-xs">
        {/* Table Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/60 bg-muted/30">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-24 hidden md:block" />
          <Skeleton className="h-4 w-16" />
        </div>

        {/* Table Rows */}
        <div className="divide-y divide-border/40">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center justify-between px-4 py-3.5 gap-4">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Skeleton className="size-8 rounded-full shrink-0" />
                <div className="space-y-1.5 flex-1 min-w-0">
                  <Skeleton className="h-3.5 w-3/4 max-w-[200px]" />
                  <Skeleton className="h-2.5 w-1/2 max-w-[140px]" />
                </div>
              </div>
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-3.5 w-24 hidden md:block" />
              <Skeleton className="size-6 rounded-md shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * List / Inbox / Notifications Skeleton
 */
export function ListSkeleton({ count = 5, className = "" }) {
  return (
    <div
      role="status"
      aria-label="Loading list"
      className={`divide-y divide-border/50 rounded-xl border border-border/70 bg-card overflow-hidden shadow-xs ${className}`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-start gap-3.5 p-4">
          <Skeleton className="size-8 rounded-lg shrink-0 mt-0.5" />
          <div className="flex-1 space-y-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-16" />
            </div>
            <Skeleton className="h-3 w-5/6" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Pixel-perfect Dashboard Overview Skeleton (matches Overview.jsx exactly)
 */
export function DashboardSkeleton() {
  return (
    <div className="portal-overview space-y-6" role="status" aria-label="Loading dashboard">
      {/* Page Heading Skeleton */}
      <div className="portal-page-heading">
        <div className="portal-heading-copy space-y-1.5">
          <Skeleton className="h-7 w-40 rounded-lg" />
          <Skeleton className="h-3.5 w-56 rounded-md" />
        </div>
        <div className="portal-page-actions">
          <Skeleton className="h-9 w-36 rounded-lg" />
        </div>
      </div>

      {/* 4 Metric Cards */}
      <MetricCardsSkeleton count={4} />

      {/* Two Columns: Recent Campaigns & Accounts */}
      <div className="dashboard-two-column">
        <div className="dashboard-section rounded-xl border border-border/70 bg-card p-4 space-y-3">
          <div className="flex items-center justify-between pb-2">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-8 w-20 rounded-lg" />
          </div>
          <div className="divide-y divide-border/40">
            {[1, 2, 3].map((i) => (
              <div key={i} className="py-3 flex items-center justify-between">
                <div className="space-y-1.5 flex-1">
                  <Skeleton className="h-3.5 w-48" />
                  <Skeleton className="h-2.5 w-32" />
                </div>
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
            ))}
          </div>
        </div>

        <div className="dashboard-section rounded-xl border border-border/70 bg-card p-4 space-y-3">
          <div className="flex items-center justify-between pb-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-8 w-20 rounded-lg" />
          </div>
          <div className="divide-y divide-border/40">
            {[1, 2, 3].map((i) => (
              <div key={i} className="py-3 flex items-center justify-between">
                <div className="space-y-1.5 flex-1">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-2.5 w-28" />
                </div>
                <Skeleton className="h-5 w-14 rounded-full" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Transactions Panel */}
      <div className="dashboard-section rounded-xl border border-border/70 bg-card p-4 space-y-3">
        <div className="flex items-center justify-between pb-2">
          <div className="space-y-1">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-2.5 w-60" />
          </div>
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
        <TableSkeleton rows={4} showFilters={false} />
      </div>
    </div>
  );
}

/**
 * Standard Full Page Skeleton (used during route Suspense / page navigation)
 */
export function PageSkeleton({ variant = "table", showMetrics = false, className = "" }) {
  return (
    <div
      role="status"
      aria-label="Loading page"
      className={`w-full max-w-7xl mx-auto space-y-6 ${className}`}
    >
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
        <div className="space-y-2">
          <Skeleton className="h-7 w-48 rounded-lg" />
          <Skeleton className="h-4 w-72 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-9 w-32 rounded-lg" />
      </div>

      {/* Optional Top Metrics */}
      {showMetrics && <MetricCardsSkeleton count={4} />}

      {/* Main Content Area */}
      {variant === "cards" ? (
        <MetricCardsSkeleton count={6} />
      ) : variant === "list" ? (
        <ListSkeleton count={6} />
      ) : (
        <TableSkeleton rows={6} />
      )}
    </div>
  );
}

/**
 * Centered Login / Auth Screen Skeleton
 */
export function AuthPageSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading sign in"
      className="min-h-screen flex items-center justify-center bg-background px-6 py-12"
    >
      <div className="w-full max-w-md rounded-2xl border border-border/70 bg-card p-6 sm:p-8 space-y-6 shadow-xs">
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-xl shrink-0" />
          <div className="space-y-1.5 flex-1">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-3 w-44" />
          </div>
        </div>
        <div className="space-y-4 pt-2">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
          <Skeleton className="h-10 w-full rounded-lg mt-2" />
        </div>
      </div>
    </div>
  );
}

/**
 * Form Fields Skeleton (rates, payment instructions, account settings)
 */
export function FormFieldsSkeleton({ count = 3, showAction = false, className = "" }) {
  return (
    <div role="status" aria-label="Loading form details" className={`space-y-4 ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      ))}
      {showAction && (
        <div className="flex justify-end pt-1">
          <Skeleton className="h-9 w-36 rounded-lg" />
        </div>
      )}
    </div>
  );
}

/**
 * Search / Combobox / Lookup Dropdown Skeleton
 */
export function SearchResultsSkeleton({ count = 3, label = "Loading search results", className = "" }) {
  return (
    <div role="status" aria-label={label} className={`space-y-1 p-1 ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-36 max-w-[70%]" />
            <Skeleton className="h-2.5 w-48 max-w-[90%]" />
          </div>
          <Skeleton className="size-4 rounded shrink-0" />
        </div>
      ))}
    </div>
  );
}

/**
 * Analytics / Chart Card Skeleton
 */
export function ChartCardSkeleton({ className = "" }) {
  return (
    <div
      role="status"
      aria-label="Loading chart"
      className={`rounded-xl border border-border/70 bg-card p-5 space-y-4 shadow-xs ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-6 w-20 rounded-full" />
      </div>
      <div className="flex h-44 items-end gap-2 pt-4">
        {[42, 68, 54, 82, 60, 90, 48, 74].map((height, i) => (
          <Skeleton key={i} className="flex-1 rounded-t-md" style={{ height: `${height}%` }} />
        ))}
      </div>
    </div>
  );
}

/**
 * Detail Panel / Request View Skeleton (sheets, filtering request detail)
 */
export function DetailSkeleton({ className = "" }) {
  return (
    <div role="status" aria-label="Loading details" className={`w-full space-y-5 ${className}`}>
      <div className="flex flex-wrap items-center gap-6 rounded-xl border border-border/70 bg-card px-4 py-3.5 shadow-xs">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-24" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-border/70 bg-card p-5 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
      <div className="rounded-xl border border-border/70 bg-card p-5 space-y-3 shadow-xs">
        <Skeleton className="h-4 w-44" />
        <div className="space-y-2 pt-1">
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-5/6" />
          <Skeleton className="h-3.5 w-2/3" />
        </div>
      </div>
    </div>
  );
}

/**
 * Campaign Detail Page Skeleton
 */
export function CampaignDetailSkeleton({ className = "" }) {
  return (
    <div role="status" aria-label="Loading campaign details" className={`flex w-full min-w-0 flex-col gap-5 ${className}`}>
      <div className="rounded-xl border border-border/70 bg-card p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-7 w-72 max-w-full" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-28 rounded-lg" />
            <Skeleton className="h-9 w-28 rounded-lg" />
          </div>
        </div>
      </div>
      <MetricCardsSkeleton count={4} />
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-xl border border-border/70 bg-card p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-28 w-full rounded-lg" />
            <div className="flex gap-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 w-24" />
            </div>
          </div>
        ))}
      </div>
      <TableSkeleton rows={5} />
    </div>
  );
}

/**
 * Campaign Report View Skeleton
 */
export function CampaignReportSkeleton({ className = "" }) {
  return (
    <div role="status" aria-label="Loading campaign report" className={`mx-auto w-full min-w-0 max-w-7xl space-y-5 pb-6 ${className}`}>
      <div className="rounded-xl border border-border/70 bg-card p-5 space-y-4 shadow-xs">
        <Skeleton className="h-3.5 w-36" />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-7 w-64 max-w-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-48" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-28 rounded-lg" />
            <Skeleton className="h-8 w-32 rounded-lg" />
          </div>
        </div>
      </div>
      <MetricCardsSkeleton count={4} />
      <div className="rounded-xl border border-border/70 bg-card px-5 py-4 space-y-2.5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-3.5 w-28" />
          <div className="flex gap-4">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-3.5 w-16" />
          </div>
        </div>
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
      <TableSkeleton rows={6} />
    </div>
  );
}

/**
 * Admin Report Editor Skeleton (matches CreateCampaignReportPage & CampaignCategoryCards)
 */
export function ReportEditorSkeleton({ className = "" }) {
  return (
    <div
      role="status"
      aria-label="Loading report editor"
      className={`mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-5 pb-6 ${className}`}
    >
      <div className="space-y-2.5">
        <Skeleton className="h-7 w-44 rounded-lg" />
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <Skeleton className="h-3.5 w-80 max-w-full" />
      </div>

      <div className="rounded-xl border border-border/70 bg-card p-5 space-y-4 shadow-xs">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg border border-border/60 p-3 space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-6 w-16" />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Skeleton className="h-9 w-64 max-w-full rounded-lg" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-8 w-28 rounded-lg" />
            <Skeleton className="h-8 w-28 rounded-lg" />
            <Skeleton className="h-8 w-32 rounded-lg" />
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map((key) => (
          <div key={key} className="rounded-xl border border-border/70 bg-card p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-5 w-10 rounded-full" />
              </div>
              <div className="flex items-center gap-2">
                <Skeleton className="h-8 w-24 rounded-lg" />
                <Skeleton className="h-8 w-24 rounded-lg" />
              </div>
            </div>
            <Skeleton className="h-36 w-full rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Pick a layout-matched route Suspense skeleton from the current path
 */
export function RouteSkeleton({ pathname, base }) {
  if (!pathname || pathname === base || pathname === `${base}/`) return <DashboardSkeleton />;
  if (/\/report\/create\/?$/.test(pathname)) return <ReportEditorSkeleton />;
  if (/\/campaigns\/[^/]+\/report\/?$/.test(pathname)) return <CampaignReportSkeleton />;
  if (/\/campaigns\/[^/]+\/?$/.test(pathname) && !/\/create\/?$/.test(pathname)) return <CampaignDetailSkeleton />;
  if (/\/number-filtering\/[^/]+\/?$/.test(pathname)) return <DetailSkeleton className="max-w-7xl mx-auto" />;
  if (/\/(notifications|activity|support)(\/|$)/.test(pathname)) return <PageSkeleton variant="list" />;
  return <PageSkeleton />;
}

/**
 * Full Workspace Skeleton (Sidebar + Topbar + Page content)
 * Used during route authentication or cold workspace initialization
 */
export function WorkspaceSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading workspace"
      className="min-h-screen flex bg-background text-foreground"
    >
      {/* Sidebar Skeleton (hidden on small screens) */}
      <aside className="hidden md:flex flex-col w-60 border-r border-border/70 bg-card/50 p-4 space-y-6 shrink-0">
        {/* Brand */}
        <div className="flex items-center gap-3 px-2 py-1">
          <Skeleton className="size-8 rounded-lg" />
          <div className="space-y-1">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-2.5 w-16" />
          </div>
        </div>

        {/* Navigation items */}
        <div className="space-y-2 flex-1 pt-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-2 py-2 rounded-lg">
              <Skeleton className="size-5 rounded-md shrink-0" />
              <Skeleton className="h-3.5 flex-1 max-w-[120px]" />
            </div>
          ))}
        </div>

        {/* Bottom user */}
        <div className="flex items-center gap-3 px-2 pt-4 border-t border-border/50">
          <Skeleton className="size-8 rounded-full" />
          <div className="space-y-1 flex-1">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-2.5 w-28" />
          </div>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar Skeleton */}
        <header className="h-14 border-b border-border/70 px-6 flex items-center justify-between gap-4 bg-card/30">
          <Skeleton className="h-9 w-64 max-w-sm rounded-lg" />
          <div className="flex items-center gap-3">
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="size-8 rounded-full" />
          </div>
        </header>

        {/* Body Content Skeleton */}
        <main className="flex-1 p-6 space-y-6">
          <PageSkeleton showMetrics={true} />
        </main>
      </div>
    </div>
  );
}
