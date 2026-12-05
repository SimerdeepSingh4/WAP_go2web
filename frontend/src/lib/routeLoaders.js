import { getRoutePrefetchHint } from "@/api/sessionToken";

export const routeLoaders = {
  LoginPage: () => import("@/features/auth/pages/Login.jsx"),
  Skiper46DevButton: () => import("@/components/dev/Skiper46DevButton.jsx"),
  ImpersonationHandoff: () => import("@/features/auth/pages/ImpersonationHandoff.jsx"),
  AdminLayout: () => import("@/features/admin/components/AdminLayout.jsx"),
  ResellerLayout: () => import("@/features/reseller/components/ResellerLayout.jsx"),
  UserLayout: () => import("@/features/user/components/UserLayout.jsx"),
  AdminOverview: () => import("@/features/admin/pages/Overview.jsx"),
  AdminCampaigns: () => import("@/features/admin/pages/Campaigns.jsx"),
  AdminContacts: () => import("@/features/admin/pages/Contacts.jsx"),
  AdminAuditLog: () => import("@/features/admin/pages/AuditLog.jsx"),
  CreditReconciliation: () => import("@/features/reconciliation/pages/ReconciliationPage.jsx"),
  AdminAccounts: () => import("@/features/admin/pages/Accounts.jsx"),
  AdminCredits: () => import("@/features/admin/pages/Credits.jsx"),
  AdminOperatingRules: () => import("@/features/admin/pages/OperatingRules.jsx"),
  ResellerOverview: () => import("@/features/reseller/pages/Overview.jsx"),
  ResellerUsers: () => import("@/features/reseller/pages/Users.jsx"),
  ResellerCredits: () => import("@/features/reseller/pages/Credits.jsx"),
  ResellerCampaigns: () => import("@/features/reseller/pages/Campaigns.jsx"),
  ResellerSettings: () => import("@/features/reseller/pages/Settings.jsx"),
  UserOverview: () => import("@/features/user/pages/UserOverview.jsx"),
  UserCredits: () => import("@/features/user/pages/Credits.jsx"),
  UserCampaigns: () => import("@/features/user/pages/Campaigns.jsx"),
  UserSettings: () => import("@/features/user/pages/Settings.jsx"),
  NotificationsPage: () => import("@/features/notifications/pages/NotificationsPage.jsx"),
  SupportChatPage: () => import("@/features/support/pages/SupportChatPage.jsx"),
  CreateCampaignPage: () => import("@/features/campaigns/pages/CreateCampaignPage.jsx"),
  CampaignDetailPage: () => import("@/features/campaigns/pages/CampaignDetailPage.jsx"),
  CampaignReportPage: () => import("@/features/campaigns/pages/CampaignReportPage.jsx"),
  CreateCampaignReportPage: () => import("@/features/campaigns/pages/CreateCampaignReportPage.jsx"),
  NumberFilteringPage: () => import("@/features/number-filtering/pages/NumberFilteringPage.jsx"),
  CreateFilteringReportPage: () => import("@/features/number-filtering/pages/CreateFilteringReportPage.jsx"),
};

const prefetched = new Set();

function runLoader(key) {
  const loader = routeLoaders[key];
  if (!loader || prefetched.has(key)) return;
  prefetched.add(key);
  loader().catch(() => {
    prefetched.delete(key);
  });
}

const sharedMatchers = [
  [/\/campaigns\/create\/?$/, "CreateCampaignPage"],
  [/\/campaigns\/new\/?$/, "CreateCampaignPage"],
  [/\/campaigns\/[^/]+\/report\/create\/?$/, "CreateCampaignReportPage"],
  [/\/campaigns\/[^/]+\/report\/?$/, "CampaignReportPage"],
  [/\/campaigns\/[^/]+\/?$/, "CampaignDetailPage"],
  [/\/number-filtering\/[^/]+\/report\/create\/?$/, "CreateFilteringReportPage"],
  [/\/number-filtering(\/|$)/, "NumberFilteringPage"],
  [/\/notifications\/?$/, "NotificationsPage"],
  [/\/support\/?$/, "SupportChatPage"],
];

export function preloadRoute(pathname) {
  if (!pathname) return;
  if (pathname === "/login") {
    runLoader("LoginPage");
    return;
  }
  if (pathname === "/") {
    const hint = getRoutePrefetchHint();
    if (hint) preloadRoute(hint);
    return;
  }
  if (pathname === "/impersonation-handoff") {
    runLoader("ImpersonationHandoff");
    return;
  }

  for (const [pattern, key] of sharedMatchers) {
    if (pattern.test(pathname)) {
      runLoader(key);
      break;
    }
  }

  if (pathname.startsWith("/admin")) {
    runLoader("AdminLayout");
    if (pathname === "/admin" || pathname === "/admin/") runLoader("AdminOverview");
    else if (pathname.startsWith("/admin/campaigns")) runLoader("AdminCampaigns");
    else if (pathname.startsWith("/admin/whitelist-numbers") || pathname.startsWith("/admin/contacts")) runLoader("AdminContacts");
    else if (pathname.startsWith("/admin/audit")) runLoader("AdminAuditLog");
    else if (pathname.startsWith("/admin/reconciliation")) runLoader("CreditReconciliation");
    else if (pathname.startsWith("/admin/resellers") || pathname.startsWith("/admin/users")) runLoader("AdminAccounts");
    else if (pathname.startsWith("/admin/credits") || pathname.startsWith("/admin/activity")) runLoader("AdminCredits");
    else if (pathname.startsWith("/admin/settings")) runLoader("AdminOperatingRules");
    return;
  }

  if (pathname.startsWith("/reseller")) {
    runLoader("ResellerLayout");
    if (pathname === "/reseller" || pathname === "/reseller/") runLoader("ResellerOverview");
    else if (pathname.startsWith("/reseller/campaigns")) runLoader("ResellerCampaigns");
    else if (pathname.startsWith("/reseller/users")) runLoader("ResellerUsers");
    else if (pathname.startsWith("/reseller/credits")) runLoader("ResellerCredits");
    else if (pathname.startsWith("/reseller/settings")) runLoader("ResellerSettings");
    return;
  }

  if (pathname.startsWith("/user")) {
    runLoader("UserLayout");
    if (pathname === "/user" || pathname === "/user/") runLoader("UserOverview");
    else if (pathname.startsWith("/user/campaigns")) runLoader("UserCampaigns");
    else if (pathname.startsWith("/user/credits")) runLoader("UserCredits");
    else if (pathname.startsWith("/user/settings")) runLoader("UserSettings");
  }
}

if (typeof window !== "undefined") {
  preloadRoute(window.location.pathname);
}
