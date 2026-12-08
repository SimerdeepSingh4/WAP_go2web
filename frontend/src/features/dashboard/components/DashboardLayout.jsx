import NotificationBell from "@/features/notifications/components/NotificationBell";
import GlobalSearch from "./GlobalSearch";
import ThemeToggle from "../../branding/components/ThemeToggle";
import HelpMenu from "./HelpMenu";
import Breadcrumbs from "@/components/navigation/Breadcrumbs";
import { Suspense, useState } from "react";
import { MotionConfig } from "motion/react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import DashboardAnnouncement from "./DashboardAnnouncement";
import { LayoutDashboard, Megaphone, Users, Building2, Wallet, ReceiptText, Settings, LogOut, ChevronDown, PanelLeftClose, PanelLeftOpen, Bell, HelpCircle, ShieldCheck, ListFilter, X } from "lucide-react";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useMutation } from "@tanstack/react-query";
import { exitFullAccessImpersonation } from "@/features/accounts/services/users.api.js";
import { useBranding } from "@/features/branding/context/branding-context";
import { useNotifications } from "@/features/notifications/hooks/useNotifications";
import UserAvatar from "@/features/accounts/components/UserAvatar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouteSkeleton } from "@/components/ui/page-skeletons";
import { preloadRoute } from "@/lib/routeLoaders";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { SidebarProvider, Sidebar, SidebarHeader, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarInset, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { toast } from "@/components/ui/toast";
import PreviewBanner from "@/components/guards/PreviewBanner";
import { useAppTour } from "@/features/tour/hooks/useAppTour";
import { ReadOnlyContext } from "@/features/auth/context/read-only.context";
import { accountRestriction } from "../../../../../shared/accountAccess.js";
import AccountAccessBanner from "@/features/auth/components/AccountAccessBanner";
import ReconciliationBanner from "@/features/reconciliation/components/ReconciliationBanner";
import CreditBalanceResult from "@/features/reconciliation/components/CreditBalanceResult";

const rolePaths = { "Super Admin": "/admin", Reseller: "/reseller", User: "/user" };
const navigation = {
  "Super Admin": [
    ["Dashboard", "", LayoutDashboard],
    ["Campaigns", "/campaigns", Megaphone],
    ["Number Filtering", "/number-filtering", ListFilter],
    // Temporarily hidden; keep the Administrators page for future staff management.
    // ["Super admins", "/administrators", Users],
    ["Resellers", "/resellers", Building2],
    ["Users", "/users", Users],
    ["Credits", "/credits", Wallet],
    ["Transactions", "/activity", ReceiptText],
    ["Whitelist Numbers", "/whitelist-numbers", Users],
    ["Activity log", "/audit", ShieldCheck],
    ["Reconciliation", "/reconciliation", ShieldCheck],
    ["Notifications", "/notifications", Bell],
    ["Settings", "/settings", Settings],
  ],
  Reseller: [
    ["Dashboard", "", LayoutDashboard],
    ["Campaigns", "/campaigns", Megaphone],
    ["Number Filtering", "/number-filtering", ListFilter],
    ["Users", "/users", Users],
    ["Credits", "/credits", Wallet],
    ["Notifications", "/notifications", Bell],
    ["Settings", "/settings", Settings],
  ],
  User: [
    ["Dashboard", "", LayoutDashboard],
    ["Campaigns", "/campaigns", Megaphone],
    ["Number Filtering", "/number-filtering", ListFilter],
    ["Credits", "/credits", Wallet],
    ["Notifications", "/notifications", Bell],
    ["Settings", "/settings", Settings],
  ],
};

function Navigation({ role, base, items }) {
  const { pathname } = useLocation();
  const { setOpenMobile, toggleSidebar, state, isMobile } = useSidebar();
  const { branding } = useBranding();
  const isCollapsed = !isMobile && state === "collapsed";
  const toggleLabel = isMobile ? "Close navigation" : isCollapsed ? "Expand sidebar" : "Collapse sidebar";
  const CollapseIcon = isMobile ? X : PanelLeftClose;
  const brandLogo = branding.logoUrl || "https://res.cloudinary.com/dyfjy8kmv/image/upload/v1793689940/Navy_Blue_Bird_Chat_Logo_n0udpf.webp";
  const brandTitle = branding.brandName || "Promotion";

  return (
    <Sidebar collapsible="icon" className="portal-sidebar">
      <SidebarHeader
        onClick={toggleSidebar}
        role="button"
        tabIndex={0}
        aria-label={toggleLabel}
        title={toggleLabel}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleSidebar();
          }
        }}
        className="portal-sidebar-header cursor-pointer select-none"
      >
        {isCollapsed ? (
          <div className="flex items-center justify-center w-full">
            <div className="portal-sidebar-logo-toggle group">
              <span className="portal-logo-layer portal-logo-default">
                <img
                  src={brandLogo}
                  alt={brandTitle}
                />
              </span>
              <span className="portal-logo-layer portal-logo-hover">
                <PanelLeftOpen className="size-5" aria-hidden="true" />
              </span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 w-full min-w-0">
            <div className="portal-brand-mark">
              <img src={brandLogo} alt="" />
            </div>
            <div className="portal-brand-copy flex-1 min-w-0">
              <strong title={brandTitle}>{brandTitle}{brandTitle === "Promotion" ? <span>.</span> : null}</strong>
              <span>{role === "Super Admin" ? "Super admin" : role}</span>
            </div>
            <CollapseIcon className="portal-sidebar-collapse-icon" aria-hidden="true" />
          </div>
        )}
      </SidebarHeader>

      <SidebarContent className="portal-sidebar-content">
        <SidebarGroup className="portal-nav-group">
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              {items.map(([label, path, Icon]) => (
                <SidebarMenuItem key={path}>
                  <SidebarMenuButton
                    isActive={pathname === `${base}${path}` || (path ? pathname.startsWith(`${base}${path}/`) : pathname === `${base}/`)}
                    aria-label={label}
                    tooltip={label}
                    render={<NavLink to={`${base}${path}`} end={!path} onMouseEnter={() => preloadRoute(`${base}${path}`)} onFocus={() => preloadRoute(`${base}${path}`)} />}
                    onClick={() => setOpenMobile(false)}
                    className="portal-nav-link"
                  >
                    <Icon aria-hidden="true" />
                    <span className="portal-nav-text">{label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}

export default function DashboardLayout({ role }) {
  const { user, logout, isLoggingOut, checkAuth } = useAuth();
  const navigate = useNavigate();
  const { startTour, hasTour } = useAppTour(role, user?._id || user?.id);
  const [open, setOpen] = useState(true);
  const { pathname } = useLocation();
  const restriction = accountRestriction(user);
  const readOnly = Boolean(restriction) && !pathname.endsWith("/support");
  const showReadOnlyNotice = () => toast.add({ title: `Your account is ${restriction}. Contact your admin to restore access.`, type: "error" });
  function blockReadOnlyAction(event) {
    const control = event.target.closest("button, [role=button], [data-slot=button], input[type=submit], input[type=file]");
    const actionLink = event.target.closest("a[href]");
    const writeLink = actionLink && /\/(?:create|new|edit)(?:[/?#]|$)|[?&]request=/.test(actionLink.getAttribute("href"));
    if ((!control && !writeLink) || control?.dataset.readonlySafe === "true") return;
    event.preventDefault();
    event.stopPropagation();
    showReadOnlyNotice();
  }
  const base = rolePaths[role];
  const section = pathname.slice(base.length + 1).split("/")[0];
  const announcementField = {
    "": "dashboardAnnouncement",
    campaigns: "campaignAnnouncement",
    "number-filtering": "filteringAnnouncement",
  }[section];
  const auditLogEnabled = Boolean(user?.auditLogEnabled);
  const items = (navigation[role] || []).filter(([, path]) => path !== "/audit" || auditLogEnabled);
  const isSupportPage = pathname.startsWith(`${base}/support`);

  // Keep a manager's data out of a workspace labelled for another role.
  const username = user?.username || role;

  const notificationQuery = useNotifications({ limit: 6 });
  const unreadNotifications = notificationQuery.data?.unreadCount || 0;
  const exitAccountAccess = useMutation({
    mutationFn: exitFullAccessImpersonation,
    onSuccess: async () => {
      await checkAuth();
      navigate("/", { replace: true });
    },
    onError: error => toast.add({ title: "Could not exit account access", description: error.message, type: "error" }),
  });

  async function signOut() {
    try { await logout(); }
    catch (error) { toast.add({ title: "Sign out failed", description: error.message, type: "error" }); }
  }

  if (user?.role !== role) return <Navigate to={rolePaths[user?.role] || "/login"} replace />;

  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.2, ease: "easeInOut" }}>
    <div className="admin-portal dashboard-portal" data-role={role} data-page={pathname}>
      {role !== "Super Admin" && <PreviewBanner />}
      <a href="#dashboard-main" className="portal-skip-link">Skip to content</a>
      <TooltipProvider>
        <SidebarProvider open={open} onOpenChange={setOpen} style={{ "--sidebar-width": "16.5rem", "--sidebar-width-icon": "4rem" }} className="portal-shell">
          <Navigation role={role} base={base} items={items} />
          <SidebarInset className="portal-inset">
            <header className="portal-topbar">
              <SidebarTrigger className="md:hidden" aria-label="Toggle navigation" />
              <div id="tour-topbar-search" className="min-w-0 flex-1 max-w-md">
                <GlobalSearch />
              </div>
              <div className="portal-topbar-actions ml-auto flex items-center gap-2">
                <div id="tour-notification-bell">
                  <NotificationBell base={base} />
                </div>
                <ThemeToggle />
                {!isSupportPage && (
                  <div className="hidden md:block">
                    <HelpMenu base={base} user={user} hasTour={hasTour} startTour={startTour} />
                  </div>
                )}

                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={`Account menu for ${username}`}
                        className="portal-profile-trigger relative"
                      />
                    }
                  >
                    <UserAvatar user={user} className="size-8.5 rounded-full border border-border bg-transparent shrink-0" />
                    <ChevronDown className="size-3.5 text-muted-foreground transition-transform portal-profile-chevron" aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="portal-account-menu w-60 p-2">
                    <div className="px-2 py-1.5">
                      <p className="text-xs font-semibold text-foreground leading-none">{username}</p>
                      <p className="text-[11px] text-muted-foreground mt-1 truncate">{user?.email || "admin@go2web.in"}</p>
                      <span className="portal-role-badge">
                        {role === "Super Admin" ? "Super admin" : role}
                      </span>
                    </div>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="md:hidden" render={<Link to={`${base}/notifications`} />}>
                      <Bell aria-hidden="true" className="size-4" />
                      <span className="flex-1">Notifications</span>
                      {unreadNotifications > 0 && (
                        <span className="rounded-full bg-red-500 text-white px-1.5 py-0.5 text-[10px] font-semibold leading-none">
                          {unreadNotifications > 99 ? "99+" : unreadNotifications}
                        </span>
                      )}
                    </DropdownMenuItem>
                    {!isSupportPage && (
                      <DropdownMenuItem className="md:hidden" render={<Link to={`${base}/support`} />}>
                        <HelpCircle aria-hidden="true" className="size-4" />
                        <span>Help & Support</span>
                      </DropdownMenuItem>
                    )}
                    {hasTour && (
                      <DropdownMenuItem className="md:hidden" onClick={() => startTour(true)}>
                        <HelpCircle aria-hidden="true" className="size-4" />
                        <span>Take a tour</span>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator className="md:hidden" />
                    <DropdownMenuItem render={<Link to={`${base}/settings`} />}>
                      <Settings aria-hidden="true" className="size-4" />
                      Settings
                    </DropdownMenuItem>
                    {user?.isImpersonation && (
                      <DropdownMenuItem disabled={exitAccountAccess.isPending} onClick={() => exitAccountAccess.mutate()}>
                        <LogOut aria-hidden="true" className="size-4" />
                        {exitAccountAccess.isPending ? "Returning to reseller…" : "Exit account access"}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem disabled={isLoggingOut} onClick={signOut} className="text-red-600 focus:text-red-600">
                      <LogOut aria-hidden="true" className="size-4" />
                      {isLoggingOut ? "Signing out…" : "Sign out"}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

            </header>
            
            <AccountAccessBanner />
            {(role === "Reseller" || role === "User") && announcementField && <DashboardAnnouncement key={announcementField} field={announcementField} />}
            {role === "Super Admin" && <ReconciliationBanner />}
            <CreditBalanceResult />
            <Breadcrumbs base={base} role={role} />
            <main id="dashboard-main" tabIndex={-1} className="portal-main">
              <ReadOnlyContext.Provider key={readOnly ? "restricted" : "editable"} value={readOnly ? { restriction, onBlocked: showReadOnlyNotice } : null}>
                <Suspense fallback={<RouteSkeleton pathname={pathname} base={base} />}>
                  {readOnly ? <fieldset className="account-readonly-content" aria-label="Read-only dashboard" onClickCapture={blockReadOnlyAction} onSubmitCapture={event => { event.preventDefault(); event.stopPropagation(); showReadOnlyNotice(); }}><Outlet /></fieldset> : <Outlet />}
                </Suspense>
              </ReadOnlyContext.Provider>
            </main>
          </SidebarInset>
        </SidebarProvider>
      </TooltipProvider>
    </div>
    </MotionConfig>
  );
}
