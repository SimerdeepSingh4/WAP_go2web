import { useDeferredValue, useState } from "react";
import { AnimatePresence } from "motion/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Bell, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { toast } from "@/components/ui/toast";
import api from "@/api/client";
import { useNotifications, useNotificationAction, useNotificationPreferences } from "../hooks/useNotifications";
import NotificationPreferences from "../components/NotificationPreferences";
import NotificationListItem from "../components/NotificationListItem";
import { FilterSelect } from "@/features/dashboard/components/shared";
import RestrictedNotifications from "../components/RestrictedNotifications";
import { accountRestriction } from "../../../../../shared/accountAccess.js";

const categoryOptions = [
  { value: "all", label: "All categories" },
  { value: "campaigns", label: "Campaigns" },
  { value: "credits", label: "Credits" },
  { value: "accounts", label: "Accounts" },
  { value: "system", label: "System" },
];

function dayLabel(value) {
  const date = new Date(value), today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined });
}

export default function NotificationsPage() {
  const { user } = useAuth();
  const restriction = accountRestriction(user);
  return restriction ? <div className="space-y-6"><h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Notifications</h1><section className="rounded-2xl border border-border bg-muted/40" aria-label="Notification history"><RestrictedNotifications restriction={restriction} /></section></div> : <NotificationHistory />;
}

function NotificationHistory() {
  const { user } = useAuth();
  const base = user.role === "Super Admin" ? "/admin" : user.role === "Reseller" ? "/reseller" : "/user";
  const client = useQueryClient();
  const [filter, setFilter] = useState("all");
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [page, setPage] = useState(1);
  const query = useNotifications({ page, limit: 20, unread: filter === "unread", archived: filter === "archived", category: category === "all" ? undefined : category, search: deferredSearch });
  const preferences = useNotificationPreferences();
  const action = useNotificationAction();
  const canManageDeliveries = user.role === "Super Admin" && !user.isPreview;
  const operations = useQuery({ queryKey: ["notificationOperations"], queryFn: async () => (await api.get("/notifications/operations")).data, enabled: canManageDeliveries, refetchInterval: 60000 });
  const retry = useMutation({ mutationFn: () => api.post("/notifications/retry"), onSuccess: () => client.invalidateQueries({ queryKey: ["notificationOperations"] }), onError: (error) => toast.add({ title: error.message, type: "error" }) });
  const changeFilter = (value) => { setFilter(value); setPage(1); };
  const clearFilters = () => { setCategory("all"); setSearch(""); setFilter("all"); setPage(1); };
  const hasFilters = Boolean((category && category !== "all") || search);
  return (
    <div className="w-full min-w-0 space-y-6 text-foreground">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5"><div className="flex items-center gap-2.5"><h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Notifications</h1>{query.data?.unreadCount > 0 && <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{query.data.unreadCount} unread</span>}</div><p className="text-xs leading-5 text-muted-foreground">Stay up to date with your campaigns, credits and account.</p></div>
        <div data-tour="notification-actions" className="flex flex-wrap items-center gap-2"><Button type="button" size="sm" variant="outline" disabled={!query.data?.unreadCount || action.isPending || user.isPreview} onClick={() => action.mutate({ id: "all" })}><CheckCheck className="size-3.5" /> Mark all read</Button><Button type="button" size="sm" variant="outline" aria-label="Clear all notifications" title="Archive all inbox notifications" disabled={!(query.data?.inboxCount ?? (filter !== "archived" ? query.data?.pagination?.total : 0)) || action.isPending || user.isPreview} onClick={() => action.mutate({ id: "all", archived: true }, { onSuccess: () => setPage(1) })}><Archive className="size-3.5" />{action.isPending && action.variables?.archived && action.variables?.id === "all" ? "Clearing..." : "Clear all"}</Button></div>
      </header>

      <section className="overflow-hidden rounded-[28px] border border-border bg-muted/40 shadow-sm" aria-label="Notification history">
        <div className="flex items-center gap-5 border-b border-border px-4 sm:px-5" aria-label="Notification filter">{[["all", "All activity"], ["unread", "Unread"], ["archived", "Archived"]].map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => changeFilter(value)} className={"relative py-3.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30 " + (filter === value ? "font-semibold text-amber-700 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-t after:bg-amber-500 dark:text-amber-300" : "text-muted-foreground hover:text-foreground")}>{label}</button>)}</div>
        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/15 px-4 py-4 sm:px-5">
          <div className="relative min-w-0 basis-full sm:max-w-sm sm:flex-1 sm:basis-0"><Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} aria-label="Search notifications" placeholder="Search notifications..." className="h-9 bg-background pl-9 text-xs focus-visible:ring-2 focus-visible:ring-ring/20" /></div>
          <FilterSelect
            id="notification-category"
            label="Notification category"
            value={category}
            onChange={(value) => {
              setCategory(value);
              setPage(1);
            }}
            options={categoryOptions}
          />
          {hasFilters && <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear search and filters" title="Clear filters" onClick={clearFilters}><X className="size-3.5" /></Button>}
        </div>
        {query.isPending && <div role="status" aria-label="Loading notifications" className="divide-y divide-border/50">{[0, 1, 2, 3].map((key) => <div key={key} className="flex gap-4 p-5"><Skeleton className="size-9 shrink-0 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-2.5 w-20" /><Skeleton className="h-3.5 w-2/3" /><Skeleton className="h-3 w-5/6" /></div></div>)}</div>}
        {query.isError && <div role="alert" className="space-y-3 p-10 text-center text-xs"><p>Could not load your notifications.</p><Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button></div>}
        <ul aria-busy={query.isFetching} className="overflow-hidden px-4 py-3 sm:px-5"><AnimatePresence initial={false}>{query.data?.items.map((item, index, items) =>
          <NotificationListItem key={`${item._id}-${filter === "archived" ? "archived" : "inbox"}`} item={item} base={base} action={action} isPreview={user.isPreview} onArchive={() => setPage(1)} day={index === 0 || dayLabel(items[index - 1].createdAt) !== dayLabel(item.createdAt) ? dayLabel(item.createdAt) : undefined} />
        )}</AnimatePresence></ul>
        {query.isSuccess && !query.data.items.length && <div className="px-5 py-14 text-center"><span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl border border-border bg-muted/25"><Bell className="size-5 text-muted-foreground" /></span><p className="text-sm font-semibold">{hasFilters ? "No matching notifications" : filter === "unread" ? "You're all caught up" : filter === "archived" ? "Nothing archived yet" : "Your updates will appear here"}</p><p className="mx-auto mt-2 max-w-xs text-xs leading-5 text-muted-foreground">{hasFilters ? "Try another search or category." : filter === "unread" ? "You've read all your latest updates." : filter === "archived" ? "Archived notifications stay available here." : "We'll keep you informed about campaigns, credits and account changes."}</p>{hasFilters && <Button type="button" size="sm" variant="outline" className="mt-4" onClick={clearFilters}>Clear filters</Button>}</div>}
        {query.data && <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/15 px-4 py-3 text-[11px] text-muted-foreground sm:px-5"><span aria-live="polite">{query.data.pagination.total ? Math.min((page - 1) * 20 + 1, query.data.pagination.total) : 0}&ndash;{Math.min(page * 20, query.data.pagination.total)} of {query.data.pagination.total} notifications</span><div className="flex items-center gap-2"><Button type="button" variant="outline" size="icon-xs" aria-label="Previous notifications" disabled={page <= 1 || query.isFetching} onClick={() => setPage(page - 1)}><ChevronLeft className="size-3.5" /></Button><span className="px-1">Page {page} of {query.data.pagination.pages}</span><Button type="button" variant="outline" size="icon-xs" aria-label="Next notifications" disabled={page >= query.data.pagination.pages || query.isFetching} onClick={() => setPage(page + 1)}><ChevronRight className="size-3.5" /></Button></div></footer>}
      </section>
      {user.role === "Super Admin" && preferences.data && <NotificationPreferences key={JSON.stringify(preferences.data)} preference={preferences.data} user={user} />}
      {user.role === "Super Admin" && preferences.isError && <p role="alert" className="text-xs text-destructive">Preferences could not be loaded. <button type="button" className="underline" onClick={() => preferences.refetch()}>Retry</button></p>}
      {canManageDeliveries && operations.data && (operations.data.failedEvents > 0 || operations.data.failedPush > 0) && (
        <details className="group overflow-hidden rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/30 sm:px-5 [&::-webkit-details-marker]:hidden">
            Delivery status
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border p-4 sm:p-5">
            <dl className="space-y-1 text-xs">
              <div className="flex gap-2"><dt className="text-muted-foreground">Failed events</dt><dd className="font-medium">{operations.data.failedEvents}</dd></div>
              <div className="flex gap-2"><dt className="text-muted-foreground">Failed browser deliveries</dt><dd className="font-medium">{operations.data.failedPush}</dd></div>
            </dl>
            <Button type="button" size="sm" variant="outline" onClick={() => retry.mutate()} disabled={retry.isPending}>
              {retry.isPending ? "Queueing retries…" : "Retry deliveries"}
            </Button>
          </div>
        </details>
      )}
    </div>
  );
}
