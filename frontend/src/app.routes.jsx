import { Suspense, lazy } from "react";
import { createBrowserRouter, Navigate, useParams, useLocation, Outlet } from "react-router";
import { useAuth } from "./features/auth/hooks/useAuth.js";
import RoleRoute from "./components/guards/RoleRoute.jsx";
import PreviewBanner from "./components/guards/PreviewBanner.jsx";
import WorkspacePageError from "./components/ui/workspace-page-error.jsx";
import AdminAccess from "./features/admin/guards/AdminAccess.jsx";
import { AuthPageSkeleton, WorkspaceSkeleton } from "./components/ui/page-skeletons.jsx";
import { routeLoaders } from "./lib/routeLoaders.js";

const LoginPage = lazy(routeLoaders.LoginPage);
const Skiper46DevButton = lazy(routeLoaders.Skiper46DevButton);
const ImpersonationHandoff = lazy(routeLoaders.ImpersonationHandoff);
const AdminLayout = lazy(routeLoaders.AdminLayout);
const ResellerLayout = lazy(routeLoaders.ResellerLayout);
const UserLayout = lazy(routeLoaders.UserLayout);
const AdminOverview = lazy(routeLoaders.AdminOverview);
const AdminCampaigns = lazy(routeLoaders.AdminCampaigns);
const AdminContacts = lazy(routeLoaders.AdminContacts);
// Temporarily hidden; retain the page component and route for future staff management.
// const Administrators = lazy(() => import("./features/admin/pages/Administrators.jsx"));
const AdminAuditLog = lazy(routeLoaders.AdminAuditLog);
const CreditReconciliation = lazy(routeLoaders.CreditReconciliation);
const AdminAccounts = lazy(routeLoaders.AdminAccounts);
const AdminCredits = lazy(routeLoaders.AdminCredits);
const AdminOperatingRules = lazy(routeLoaders.AdminOperatingRules);

const ResellerOverview = lazy(routeLoaders.ResellerOverview);
const ResellerUsers = lazy(routeLoaders.ResellerUsers);
const ResellerCredits = lazy(routeLoaders.ResellerCredits);
const ResellerCampaigns = lazy(routeLoaders.ResellerCampaigns);
const ResellerSettings = lazy(routeLoaders.ResellerSettings);

const UserOverview = lazy(routeLoaders.UserOverview);
const UserCredits = lazy(routeLoaders.UserCredits);
const UserCampaigns = lazy(routeLoaders.UserCampaigns);
const UserSettings = lazy(routeLoaders.UserSettings);

const NotificationsPage = lazy(routeLoaders.NotificationsPage);
const SupportChatPage = lazy(routeLoaders.SupportChatPage);
const CreateCampaignPage = lazy(routeLoaders.CreateCampaignPage);
const CampaignDetailPage = lazy(routeLoaders.CampaignDetailPage);
const CampaignReportPage = lazy(routeLoaders.CampaignReportPage);
const CreateCampaignReportPage = lazy(routeLoaders.CreateCampaignReportPage);
const NumberFilteringPage = lazy(routeLoaders.NumberFilteringPage);
const CreateFilteringReportPage = lazy(routeLoaders.CreateFilteringReportPage);
const supportError = <WorkspacePageError title="Support chat couldn’t open" reloadLabel="Reload chat" />;
const filteringError = <WorkspacePageError title="Number Filtering couldn’t open" />;
const settingsError = <WorkspacePageError title="Settings couldn’t open" reloadLabel="Reload settings" />;

function RoleCampaignDetailRedirect() {
  const { user } = useAuth();
  const { id } = useParams();
  if (user?.role === "Super Admin") {
    return <Navigate to={`/admin/campaigns/${id}`} replace />;
  }
  const base = user?.role === "Reseller" ? "/reseller" : "/user";
  return <Navigate to={`${base}/campaigns/${id}/report`} replace />;
}

function RoleCampaignReportRedirect() {
  const { user } = useAuth();
  const { id } = useParams();
  const base = user?.role === "Super Admin" ? "/admin" : user?.role === "Reseller" ? "/reseller" : "/user";
  return <Navigate to={`${base}/campaigns/${id}/report`} replace />;
}

function AuditLogRoute() {
  const { user } = useAuth();
  if (!user?.auditLogEnabled) {
    return <Navigate to="/admin" replace />;
  }
  return <AdminAuditLog />;
}

function Dashboard() {
  const { user } = useAuth();

  if (user?.role === "Super Admin" && !user?.isPreview) {
    return <Navigate to="/admin" replace />;
  }
  if (user?.role === "Reseller") {
    return <Navigate to="/reseller" replace />;
  }
  if (user?.role === "User") {
    return <Navigate to="/user" replace />;
  }

  return <Navigate to="/login" replace />;
}

function ProtectedRoute({ children }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <WorkspaceSkeleton />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <>
      <PreviewBanner />
      {children}
    </>
  );
}

function PublicRoute({ children }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AuthPageSkeleton />;
  }

  if (user) {
    return <Navigate to="/" replace />;
  }

  return children;
}

function RootDevLayout() {
  const { user, isLoading } = useAuth();
  const { pathname } = useLocation();
  const inWorkspace = /^\/(admin|reseller|user)(\/|$)/.test(pathname);
  return (
    <>
      <Outlet />
      {user && !isLoading && inWorkspace && (
        <Suspense fallback={null}>
          <Skiper46DevButton />
        </Suspense>
      )}
    </>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootDevLayout />,
    children: [
      {
        path: "/",
        element: (
          <ProtectedRoute>
            <Dashboard />
          </ProtectedRoute>
        ),
      },
  {
    path: "/admin",
    element: (
      <ProtectedRoute>
        <AdminAccess>
          <AdminLayout />
        </AdminAccess>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <AdminOverview /> },
      { path: "campaigns", element: <AdminCampaigns /> },
      { path: "campaigns/:id", element: <CampaignDetailPage /> },
      { path: "campaigns/:id/report/create", element: <CreateCampaignReportPage /> },
      { path: "campaigns/:id/report", element: <CampaignReportPage /> },
      { path: "number-filtering", element: <NumberFilteringPage base="/admin" />, errorElement: filteringError },
      { path: "number-filtering/:id", element: <NumberFilteringPage base="/admin" />, errorElement: filteringError },
      { path: "number-filtering/:id/report/create", element: <CreateFilteringReportPage />, errorElement: filteringError },
      { path: "whitelist-numbers", element: <AdminContacts /> },
      { path: "contacts", element: <Navigate to="/admin/whitelist-numbers" replace /> },
      { path: "reports", element: <Navigate to="/admin/campaigns?status=unreported" replace /> },
      // { path: "administrators", element: <Administrators /> },
      { path: "audit", element: <AuditLogRoute /> },
      { path: "reconciliation", element: <CreditReconciliation /> },
      { path: "resellers", element: <AdminAccounts key="resellers" role="Reseller" /> },
      { path: "users", element: <AdminAccounts key="users" role="User" /> },
      { path: "credits", element: <AdminCredits key="credits" /> },
      { path: "activity", element: <AdminCredits key="activity" activity /> },
      { path: "notifications", element: <NotificationsPage /> },
      { path: "support", element: <SupportChatPage />, errorElement: supportError },
      { path: "settings", element: <AdminOperatingRules /> },
    ],
  },
  {
    path: "/reseller",
    element: (
      <RoleRoute allowedRoles={["Super Admin", "Reseller"]}>
        <ResellerLayout />
      </RoleRoute>
    ),
    children: [
      { index: true, element: <ResellerOverview /> },
      { path: "campaigns", element: <ResellerCampaigns /> },
      { path: "campaigns/create", element: <CreateCampaignPage /> },
      { path: "campaigns/new", element: <CreateCampaignPage /> },
      { path: "campaigns/:id", element: <CampaignDetailPage /> },
      { path: "campaigns/:id/report", element: <CampaignReportPage /> },
      { path: "reports", element: <Navigate to="/reseller/campaigns?status=unreported" replace /> },
      { path: "number-filtering", element: <NumberFilteringPage base="/reseller" />, errorElement: filteringError },
      { path: "number-filtering/new", element: <NumberFilteringPage base="/reseller" create />, errorElement: filteringError },
      { path: "number-filtering/:id", element: <NumberFilteringPage base="/reseller" />, errorElement: filteringError },
      { path: "users", element: <ResellerUsers /> },
      { path: "credits", element: <ResellerCredits key="credits" /> },
      { path: "activity", element: <Navigate to="/reseller/credits" replace /> },
      { path: "notifications", element: <NotificationsPage /> },
      { path: "support", element: <SupportChatPage />, errorElement: supportError },
      { path: "settings", element: <ResellerSettings />, errorElement: settingsError },
    ],
  },
  {
    path: "/user",
    element: (
      <RoleRoute allowedRoles={["Super Admin", "Reseller", "User"]}>
        <UserLayout />
      </RoleRoute>
    ),
    children: [
      { index: true, element: <UserOverview /> },
      { path: "campaigns", element: <UserCampaigns /> },
      { path: "campaigns/create", element: <CreateCampaignPage /> },
      { path: "campaigns/new", element: <CreateCampaignPage /> },
      { path: "campaigns/:id", element: <CampaignDetailPage /> },
      { path: "campaigns/:id/report", element: <CampaignReportPage /> },
      { path: "number-filtering", element: <NumberFilteringPage base="/user" />, errorElement: filteringError },
      { path: "number-filtering/new", element: <NumberFilteringPage base="/user" create />, errorElement: filteringError },
      { path: "number-filtering/:id", element: <NumberFilteringPage base="/user" />, errorElement: filteringError },
      { path: "credits", element: <UserCredits key="credits" /> },
      { path: "activity", element: <Navigate to="/user/credits" replace /> },
      { path: "notifications", element: <NotificationsPage /> },
      { path: "support", element: <SupportChatPage />, errorElement: supportError },
      { path: "settings", element: <UserSettings />, errorElement: settingsError },
    ],
  },
  // ── Standalone campaign routes for direct access ──
  {
    path: "/campaigns/:id",
    element: (
      <ProtectedRoute>
        <RoleCampaignDetailRedirect />
      </ProtectedRoute>
    ),
  },
  {
    path: "/campaigns/:id/report",
    element: (
      <ProtectedRoute>
        <RoleCampaignReportRedirect />
      </ProtectedRoute>
    ),
  },
  // ── Standalone campaign creation routes for direct access ──
  {
    path: "/campaigns/create",
    element: (
      <RoleRoute allowedRoles={["Reseller", "User"]}>
        <CreateCampaignPage />
      </RoleRoute>
    ),
  },
  {
    path: "/campaigns/new",
    element: (
      <RoleRoute allowedRoles={["Reseller", "User"]}>
        <CreateCampaignPage />
      </RoleRoute>
    ),
  },
  {
    path: "/impersonation-handoff",
    element: <ImpersonationHandoff />,
  },
  {
    path: "/login",
    element: (
      <PublicRoute>
        <LoginPage />
      </PublicRoute>
    ),
  },
  {
    path: "/account-expired",
    element: (
      <ProtectedRoute>
        <Navigate to="/" replace />
      </ProtectedRoute>
    ),
  },
  {
    path: "*",
    element: <Navigate to="/" replace />,
  },
    ],
  },
]);
