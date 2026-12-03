import CampaignReference from "@/features/campaigns/components/CampaignReference";
import CampaignStatusMenu from "@/features/campaigns/components/CampaignStatusMenu";
import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useSearchParams, Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Popover } from "@base-ui/react/popover";
import { MoreHorizontal, Eye, FileText, FilePlus2, Pencil, CalendarDays, Trash2, Download, Image as ImageIcon, Video, MessageSquare, Users, CheckCircle2, Clock, X, Loader2 } from "lucide-react";
import CampaignDeleteDialog from "@/features/campaigns/components/CampaignDeleteDialog";
import { useAdminMutation, useAdminQuery } from "../hooks/useAdmin";
import { adminActions } from "../services/admin.api.js";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import CampaignFilterCalendar from "../components/CampaignFilterCalendar";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { PageHeading, QueryState, DataTable, StatusBadge, ClearFiltersButton } from "../../dashboard/components/shared";
import { number, dateTime, ownerName, needsReport, published, hasReportDraft, waiting, statusLabels } from "../../../lib/format";
import CampaignDetail from "../components/CampaignDetail";
import UserAvatar from "@/features/accounts/components/UserAvatar";
import { downloadProfileDp } from "@/features/campaigns/lib/downloadProfileDp";
import { toast } from "@/components/ui/toast";
import "@/features/campaigns/components/campaign-list.css";

const IST_OFFSET = 330 * 60_000;

function campaignDay(value) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp + IST_OFFSET).toISOString().slice(0, 10) : null;
}

function dateFromKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : undefined;
}

function dateKey(date) {
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function MessageTypeBadge({ type }) {
  const norm = (type || "").toLowerCase();
  if (norm === "image") {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200/60 dark:border-blue-900/60">
        <ImageIcon className="size-2.5 text-blue-600 dark:text-blue-400" />
        Image
      </span>
    );
  }
  if (norm === "video") {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-purple-50 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300 border border-purple-200/60 dark:border-purple-900/60">
        <Video className="size-2.5 text-purple-600 dark:text-purple-400" />
        Video
      </span>
    );
  }
  if (norm === "document" || norm === "pdf") {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200/60 dark:border-amber-900/60">
        <FileText className="size-2.5 text-amber-600 dark:text-amber-400" />
        Document
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-muted text-muted-foreground border border-border/50">
      <MessageSquare className="size-2.5 text-muted-foreground" />
      {norm ? norm.charAt(0).toUpperCase() + norm.slice(1) : "Text"}
    </span>
  );
}

function CampaignReportBadge({ campaign }) {
  if (published(campaign)) {
    const isFailure = campaign.status === "failed";
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
        <span className={isFailure ? undefined : "admin-campaign-published-label"}>
          {isFailure ? "Failure report" : `Published (${number(campaign.campaignSummary?.delivered ?? 0)})`}
        </span>
      </span>
    );
  }
  const reportPath = `/admin/campaigns/${campaign._id}/report`;
  if (hasReportDraft(campaign)) {
    return (
      <Link
        to={reportPath}
        aria-label={`Draft saved. Review and publish the report for ${campaign.campaignTitle}`}
        className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
      >
        <Pencil className="size-3 shrink-0" aria-hidden="true" />
        <span>Draft saved</span>
      </Link>
    );
  }
  return (
    <Link
      to={`${reportPath}/create`}
      aria-label={`Awaiting report. Create a report for ${campaign.campaignTitle}`}
      className="inline-flex items-center gap-1 rounded-full border border-border/50 bg-muted/60 px-2 py-0.5 text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Clock className="size-3 shrink-0" aria-hidden="true" />
      <span>Awaiting report</span>
    </Link>
  );
}

function formatSubmitted(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return "—";
  const str = dateTime(value);
  const parts = str.split(", ");
  if (parts.length === 2) {
    return (
      <div className="flex flex-col text-xs leading-tight">
        <span className="font-medium text-foreground/85">{parts[0]}</span>
        <span className="text-[11px] text-muted-foreground">{parts[1]}</span>
      </div>
    );
  }
  return <span className="text-xs text-muted-foreground">{str}</span>;
}

export default function Campaigns({ reports = false }) {
  const query = useAdminQuery("campaigns");
  const [params, setParams] = useSearchParams();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [draftRange, setDraftRange] = useState({ from: undefined, to: undefined });
  const queryClient = useQueryClient();
  const [campaignToDelete, setCampaignToDelete] = useState(null);
  const [campaignToFail, setCampaignToFail] = useState(null);
  const [updatingStatusId, setUpdatingStatusId] = useState(null);
  const deleteMutation = useAdminMutation("deleteCampaign", "Campaign deleted successfully", () => setCampaignToDelete(null));
  const statusMutation = useMutation({
    mutationFn: ({ id, status: nextStatus }) => adminActions.status({ id, status: nextStatus }),
    onMutate: ({ id }) => setUpdatingStatusId(id),
    onSuccess: async (_data, { id, status: nextStatus }) => {
      setCampaignToFail(null);
      toast.add({ title: `Campaign status updated to "${statusLabels[nextStatus] || nextStatus}"`, type: "success" });
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
      for (const key of ["campaigns", "admin-campaigns", "user-campaigns", "reseller-campaigns"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      queryClient.invalidateQueries({ queryKey: ["campaign-detail", id] });
      queryClient.invalidateQueries({ queryKey: ["campaign-report", id] });
    },
    onError: (error) => {
      toast.add({ title: "Status update failed", description: error?.response?.data?.message || error.message, type: "error" });
    },
    onSettled: () => setUpdatingStatusId(null),
  });
  const handleStatusChange = (campaign, nextStatus) => {
    if (!nextStatus || nextStatus === campaign.status) return;
    if (nextStatus === "failed") {
      setCampaignToFail(campaign);
      return;
    }
    statusMutation.mutate({ id: campaign._id, status: nextStatus });
  };
  const today = dateFromKey(campaignDay(new Date()));
  const yesterday = today ? new Date(today.getTime() - 86400000) : undefined;
  const sevenDaysAgo = today ? new Date(today.getTime() - 6 * 86400000) : undefined;
  const search = params.get("search") || "";
  const selectedDateKey = params.get("date") || "";
  const rangeFromKey = params.get("from") || selectedDateKey;
  const rangeToKey = params.get("to") || selectedDateKey;
  const selectedRange = {
    from: dateFromKey(rangeFromKey),
    to: dateFromKey(rangeToKey),
  };
  const hasCompleteRange = Boolean(selectedRange.from && selectedRange.to);
  const defaultStatus = reports || hasCompleteRange ? "all" : "active";
  const rawStatus = params.get("status") || defaultStatus;
  const presetParam = params.get("preset") || "";
  const detectedPreset = (() => {
    if (presetParam) return presetParam;
    if (!hasCompleteRange) return "custom";
    if (today && rangeFromKey === dateKey(today) && rangeToKey === dateKey(today)) return "today";
    if (yesterday && rangeFromKey === dateKey(yesterday) && rangeToKey === dateKey(yesterday)) return "yesterday";
    if (sevenDaysAgo && today && rangeFromKey === dateKey(sevenDaysAgo) && rangeToKey === dateKey(today)) return "7days";
    return "custom";
  })();
  const [activePreset, setActivePreset] = useState("custom");
  const hasDateFilter = Boolean(selectedDateKey || params.has("from") || params.has("to") || params.has("preset"));

  function applyRange(start, end, preset) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("date");
        next.delete("status");
        next.set("from", start);
        next.set("to", end);
        if (preset) {
          next.set("preset", preset);
        } else {
          next.delete("preset");
        }
        return next;
      },
      { replace: true }
    );
    setCalendarOpen(false);
  }

  function applyPreset(preset) {
    if (preset === "today" && today) {
      const k = dateKey(today);
      applyRange(k, k, "today");
    } else if (preset === "yesterday" && yesterday) {
      const k = dateKey(yesterday);
      applyRange(k, k, "yesterday");
    } else if (preset === "7days" && sevenDaysAgo && today) {
      applyRange(dateKey(sevenDaysAgo), dateKey(today), "7days");
    } else if (preset === "custom") {
      setActivePreset("custom");
    }
  }

  const dateFilterLabel = (() => {
    if (!hasCompleteRange) {
      return rangeFromKey ? "Select end date" : "Filter by date";
    }
    if (presetParam === "today" || (today && rangeFromKey === dateKey(today) && rangeToKey === dateKey(today))) {
      return "Today";
    }
    if (presetParam === "yesterday" || (yesterday && rangeFromKey === dateKey(yesterday) && rangeToKey === dateKey(yesterday))) {
      return "Yesterday";
    }
    if (presetParam === "7days" || (sevenDaysAgo && today && rangeFromKey === dateKey(sevenDaysAgo) && rangeToKey === dateKey(today))) {
      return "7days";
    }
    return selectedRange.from.getTime() === selectedRange.to.getTime()
      ? selectedRange.from.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
      : `${selectedRange.from.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} – ${selectedRange.to.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`;
  })();
  const reducedMotion = useReducedMotion();
  const selected = params.get("campaign");

  function update(key, value) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        value ? next.set(key, value) : next.delete(key);
        return next;
      },
      { replace: true }
    );
  }

  const all = query.data?.data || [];
  const datedCampaigns = hasCompleteRange
    ? all.filter((campaign) => {
        const day = campaignDay(campaign.createdAt);
        return day && day >= rangeFromKey && day <= rangeToKey;
      })
    : all;

  const isFinished = (campaign) => ["completed", "sent", "failed"].includes(campaign.status);
  const isCompletedUnreported = (campaign) => ["completed", "sent"].includes(campaign.status) && !published(campaign);

  // Metrics counts
  const totalCount = datedCampaigns.length;
  const activeCount = datedCampaigns.filter((c) => !isFinished(c)).length;
  const finishedCount = datedCampaigns.filter(isFinished).length;
  const completedUnreportedCount = datedCampaigns.filter(isCompletedUnreported).length;
  const needsReportCount = datedCampaigns.filter(needsReport).length;
  const status = !reports && rawStatus === "unreported" && completedUnreportedCount === 0 ? defaultStatus : rawStatus;
  const hasFilters = Boolean(search || status !== defaultStatus || hasDateFilter);

  const rows = datedCampaigns.filter((c) => {
    const matches = `${c.campaignTitle} CMP-${c._id} ${ownerName(c.userId)} ${c.userId?.email || ""}`
      .toLowerCase()
      .includes(search.toLowerCase());
    const matchesStatus =
      status === "all" ||
      (status === "active"
        ? !isFinished(c)
        : status === "finished"
        ? isFinished(c)
        : status === "unreported"
        ? (reports ? needsReport(c) : isCompletedUnreported(c))
        : status === "published"
        ? published(c)
        : status === "pending"
        ? waiting(c)
        : c.status === status || (status === "completed" && c.status === "sent"));
    return matches && matchesStatus;
  });

  const columns = [
    {
      key: "campaignId",
      label: "Campaign ID",
      className: "w-28 whitespace-nowrap",
      render: campaign => <CampaignReference campaign={campaign} compact />
    },
    {
      key: "title",
      label: "Campaign",
      className: "w-48 whitespace-nowrap",
      sort: (c) => c.campaignTitle,
      render: (c) => (
        <div className="campaign-title-copy flex w-44 max-w-full min-w-0 flex-col gap-1">
          <Link
            to={`/admin/campaigns/${c._id}`}
            title={c.campaignTitle}
            className="block overflow-hidden text-ellipsis whitespace-nowrap text-left text-xs font-semibold text-foreground transition-colors hover:text-primary hover:underline"
          >
            {c.campaignTitle}
          </Link>
          <div className="admin-campaign-title-meta flex flex-wrap items-center gap-x-1.5">
            <div className="admin-campaign-compact-detail"><CampaignReference campaign={c} compact /></div>
            <div className="admin-campaign-message-type"><MessageTypeBadge type={c.messageType} /></div>
          </div>
        </div>
      ),
    },
    {
      key: "owner",
      label: "Account",
      className: "w-px whitespace-nowrap",
      sort: (c) => ownerName(c.userId),
      render: (c) => (
        <div className="campaign-account-cell flex w-max max-w-44 items-center gap-3">
          <div className="campaign-account-avatar relative size-9 shrink-0">
            <UserAvatar user={c.userId} className="size-9" />
            {(c.profileDp || c.userId?.dp_img) && (
              <button
                type="button"
                onClick={async (event) => {
                  event.stopPropagation();
                  try { await downloadProfileDp(c._id); }
                  catch (error) { toast.add({ title: "DP download failed", description: error.response?.data?.message || "Could not download profile picture.", type: "error" }); }
                }}
                aria-label={`Download profile picture for ${ownerName(c.userId)}`}
                title={`Download ${ownerName(c.userId)}’s profile picture`}
                className="absolute -right-1 -bottom-0.5 z-10 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground shadow-xs outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                style={{ minHeight: 20, minWidth: 20 }}
              >
                <Download aria-hidden="true" className="size-3" />
              </button>
            )}
          </div>
          <div className="campaign-account-name min-w-0 max-w-32">
            <p className="overflow-hidden text-ellipsis whitespace-nowrap text-xs font-medium text-foreground" title={ownerName(c.userId)}>
              {ownerName(c.userId)}
            </p>
            <p className="text-[11px] capitalize text-muted-foreground">
              {c.userId?.role || "—"}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "audience",
      label: "Recipients",
      className: "w-28 whitespace-nowrap",
      sort: (c) => c.totalRecipients,
      render: (c) => (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-muted/70 text-foreground border border-border/60 tabular-nums">
          <Users className="size-3 shrink-0 text-muted-foreground" />
          {number(c.totalRecipients)}
        </span>
      ),
    },
    {
      key: "status",
      label: "Status",
      className: "w-32 whitespace-nowrap",
      render: (c) => (
        <div className="admin-campaign-status flex items-center gap-1.5">
          {reports ? (
            <StatusBadge status={c.status} />
          ) : (
            <CampaignStatusMenu
              campaign={c}
              isUpdating={statusMutation.isPending && updatingStatusId === c._id}
              disabled={statusMutation.isPending}
              onSelect={(nextStatus) => handleStatusChange(c, nextStatus)}
            />
          )}
          <div className="admin-campaign-compact-detail"><CampaignReportBadge campaign={c} /></div>
        </div>
      ),
    },
    {
      key: "report",
      label: "Report",
      className: "w-36 whitespace-nowrap",
      render: (c) => <CampaignReportBadge campaign={c} />,
    },
    ...(!reports
      ? [
          {
            key: "created",
            label: "Submitted",
            className: "w-36 whitespace-nowrap",
            sort: (c) => new Date(c.createdAt).getTime(),
            render: (c) => formatSubmitted(c.createdAt),
          },
        ]
      : [
          {
            key: "delivered",
            label: "Delivered",
            className: "w-28 whitespace-nowrap",
            render: (c) => (published(c) ? number(c.campaignSummary?.delivered ?? 0) : "—"),
          },
        ]),
    {
      key: "actions",
      label: <span className="sr-only">Actions</span>,
      className: "w-12 text-right",
      render: (c) => {
        const isPublished = published(c);
        const isDraft = hasReportDraft(c);
        const isFailed = c.status === "failed";
        const createOrEditLabel = isDraft
          ? (isFailed ? "Edit Failure Draft" : "Edit Draft Report")
          : (isFailed ? "Create Failure Report" : "Create Report");
        return (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon" aria-label={`Actions for ${c.campaignTitle}`} />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem render={<Link to={`/admin/campaigns/${c._id}`} />}>
                <Eye className="size-4 mr-2" />
                View Campaign
              </DropdownMenuItem>
              {isPublished ? (
                <>
                  <DropdownMenuItem render={<Link to={`/admin/campaigns/${c._id}/report`} />}>
                    <FileText className="size-4 mr-2" />
                    {isFailed ? "View Failure Report" : "View Report"}
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<Link to={`/admin/campaigns/${c._id}/report/create`} />}>
                    <Pencil className="size-4 mr-2" />
                    {isFailed ? "Edit Failure Report" : "Edit Report"}
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem render={<Link to={`/admin/campaigns/${c._id}/report/create`} />}>
                    {isDraft ? <Pencil className="size-4 mr-2" /> : <FilePlus2 className="size-4 mr-2" />}
                    {createOrEditLabel}
                  </DropdownMenuItem>
                  {isDraft && (
                    <DropdownMenuItem render={<Link to={`/admin/campaigns/${c._id}/report`} />}>
                      <CheckCircle2 className="size-4 mr-2" />
                      Review &amp; Publish
                    </DropdownMenuItem>
                  )}
                </>
              )}
              <DropdownMenuItem
                className="text-destructive focus:text-destructive cursor-pointer"
                onClick={() => setCampaignToDelete(c)}
              >
                <Trash2 className="size-4 mr-2" />
                Delete Campaign
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  const quickFilterTabs = reports
    ? [
        { label: "All reports", val: "all", count: totalCount },
        { label: "Needs report", val: "unreported", count: needsReportCount },
        { label: "Published", val: "published", count: datedCampaigns.filter(published).length },
      ]
    : [
        { label: "Active", val: "active", count: activeCount },
        { label: "Completed & Failed", val: "finished", count: finishedCount },
        ...(completedUnreportedCount > 0
          ? [{ label: "Needs report", val: "unreported", count: completedUnreportedCount }]
          : []),
        { label: "All", val: "all", count: totalCount },
      ];

  return (
    <>
      <PageHeading
        title={reports ? "Reports" : "Campaigns"}
        description={
          reports
            ? "Review and publish recorded campaign results."
            : "Review submissions and update campaign status."
        }
      />

      {/* Filter Tabs Bar */}
      <div className="campaign-list-toolbar flex flex-col gap-3 border-b pb-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <div
          data-tour="campaign-status"
          className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto md:flex-wrap md:items-center md:gap-1.5"
        >
          {quickFilterTabs.map((tab, index) => {
            const isCurrent = status === tab.val;
            const spanLastOdd =
              quickFilterTabs.length % 2 === 1 && index === quickFilterTabs.length - 1
                ? "col-span-2 md:col-span-1"
                : "";
            return (
              <button
                key={tab.val}
                type="button"
                onClick={() => update("status", tab.val === defaultStatus ? "" : tab.val)}
                className={`inline-flex min-h-10 items-center justify-between gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors md:min-h-0 md:justify-center md:rounded-md md:py-1.5 ${spanLastOdd} ${
                  isCurrent
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="truncate">{tab.label}</span>
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-semibold tabular-nums ${
                    isCurrent ? "bg-primary-foreground/20 text-primary-foreground" : "bg-muted-foreground/15 text-foreground"
                  }`}
                >
                  {query.isSuccess ? tab.count : "-"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex w-full items-center gap-2 md:ml-auto md:w-[236px]">
          <Popover.Root open={calendarOpen} onOpenChange={(open) => {
            if (open) {
              setDraftRange(selectedRange);
              setActivePreset("");
            }
            setCalendarOpen(open);
          }}>
            <Popover.Trigger
                render={<Button data-tour="campaign-dates" data-filtered={hasCompleteRange || undefined} type="button" title={dateFilterLabel} variant={hasCompleteRange ? "default" : "outline"} size="sm" className="campaign-date-filter-trigger gap-2" />}
            >
              <CalendarDays className="size-4" />
              <span className="truncate">{dateFilterLabel}</span>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner align="end" sideOffset={8} className="z-50">
                <Popover.Popup className="campaign-calendar-popup">
                  {activePreset === "custom" ? (
                    <>
                      <CampaignFilterCalendar
                        latestDate={today}
                        selected={draftRange}
                        defaultMonth={draftRange.from || selectedRange.from || new Date()}
                        onSelect={(range) => setDraftRange(range || { from: undefined, to: undefined })}
                      />
                      <p className="px-2 pb-2 text-center text-xs text-muted-foreground" aria-live="polite">
                        {draftRange.from && !draftRange.to ? "Select an end date" : "Select a start and end date"}
                      </p>
                      <div className="flex justify-between gap-2 border-t border-border px-2 pt-2">
                        <Button type="button" size="sm" variant="ghost" onClick={() => setDraftRange({ from: undefined, to: undefined })}>Clear</Button>
                        <div className="flex gap-2">
                          <Button type="button" size="sm" variant="outline" onClick={() => setCalendarOpen(false)}>Cancel</Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!draftRange.from || !draftRange.to || draftRange.from > today || draftRange.to > today}
                            onClick={() => {
                              const start = dateKey(draftRange.from);
                              const end = dateKey(draftRange.to);
                              applyRange(start <= end ? start : end, start <= end ? end : start, "custom");
                            }}
                          >
                            Apply range
                          </Button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="border-b border-border px-3 py-2">
                        <span className="text-xs font-semibold text-foreground">Filter by date</span>
                      </div>
                      <div className="p-2 space-y-1">
                        {[
                          { id: "today", label: "Today", desc: today?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) },
                          { id: "yesterday", label: "Yesterday", desc: yesterday?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) },
                          { id: "7days", label: "7days", desc: sevenDaysAgo && today ? `${sevenDaysAgo.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} – ${today.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : "" },
                          { id: "custom", label: "Custom days", desc: "" },
                        ].map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              if (item.id === "custom") {
                                setActivePreset("custom");
                              } else {
                                applyPreset(item.id);
                              }
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                              detectedPreset === item.id
                                ? "bg-primary text-primary-foreground font-semibold"
                                : "hover:bg-muted text-foreground"
                            }`}
                          >
                            <span>{item.label}</span>
                            {item.desc ? (
                              <span className={`text-[11px] ${detectedPreset === item.id ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                                {item.desc}
                              </span>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
          <motion.div initial={false} animate={{ opacity: hasFilters ? 1 : 0 }} transition={{ duration: reducedMotion ? 0 : 0.16 }} style={{ display: hasFilters ? undefined : "none" }} aria-hidden={!hasFilters}>
            <Button variant="ghost" size="icon" aria-label="Clear all filters" title="Clear all filters" disabled={!hasFilters} tabIndex={hasFilters ? 0 : -1} onClick={() => setParams({})}>
              <X aria-hidden="true" />
            </Button>
          </motion.div>
        </div>
      </div>

      <QueryState
        query={query}
        empty={!rows.length}
        emptyTitle={hasFilters ? "No campaigns match your filters" : reports ? "No campaign reports yet" : "No campaigns yet"}
        emptyDescription={hasCompleteRange ? "No campaigns were submitted during this date range." : "Campaigns created by your resellers and users will appear here."}
        emptyAction={hasFilters && <ClearFiltersButton keys={["search", "status", "date", "from", "to", "preset"]} />}
      >
        <DataTable
          key={`${search}-${status}-${rangeFromKey}-${rangeToKey}`}
          caption={reports ? "Campaign performance reports" : "Campaign list"}
          rows={rows}
          columns={columns}
          compact={true}
          className="campaign-list-table admin-campaign-table"
          mobile={{ featured: ["status", "report", "audience"] }}
        />
      </QueryState>

      {selected && (
        <CampaignDetail
          key={selected}
          id={selected}
          initialReport={params.get("editReport") === "1"}
          initialStatus={params.get("editStatus") === "1"}
          onClose={() => {
            setParams((current) => {
              const next = new URLSearchParams(current);
              next.delete("campaign");
              next.delete("editReport");
              next.delete("editStatus");
              return next;
            });
          }}
        />
      )}

      {campaignToFail && (
        <Dialog open onOpenChange={(open) => { if (!open && !statusMutation.isPending) setCampaignToFail(null); }}>
          <DialogContent className="gap-5 rounded-2xl p-5 sm:max-w-sm">
            <DialogHeader className="gap-1.5 pr-6">
              <DialogTitle>Mark campaign as failed?</DialogTitle>
              <DialogDescription className="text-xs leading-5">
                <strong className="text-foreground">{campaignToFail.campaignTitle}</strong> will be marked as failed. Credits are refunded when you publish its failure report.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="m-0 flex-row justify-end rounded-none border-0 bg-transparent p-0">
              <Button type="button" variant="ghost" size="sm" disabled={statusMutation.isPending} onClick={() => setCampaignToFail(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={statusMutation.isPending}
                onClick={() => statusMutation.mutate({ id: campaignToFail._id, status: "failed" })}
              >
                {statusMutation.isPending && <Loader2 className="size-3.5 animate-spin" />}
                Mark as failed
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {campaignToDelete && <CampaignDeleteDialog campaign={campaignToDelete} mutation={deleteMutation} onClose={() => setCampaignToDelete(null)} />}
    </>
  );
}
