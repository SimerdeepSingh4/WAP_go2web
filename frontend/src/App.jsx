import { RouterProvider } from "react-router";
import { ThemeProvider } from "./features/branding/context/ThemeProvider.jsx";
import { AuthProvider } from "./features/auth/context/auth.context.jsx";
import { BrandingProvider } from "./features/branding/context/BrandingContext.jsx";
import { SocketProvider } from "./features/socket/context/socket.context.jsx";
import { router } from "./app.routes.jsx";
import { Toaster } from "./components/ui/toast";
import { Suspense, useEffect } from "react";
import { useAuthContext } from "./features/auth/context/auth.context.jsx";
import { AuthPageSkeleton, WorkspaceSkeleton } from "./components/ui/page-skeletons.jsx";

function RootSuspenseFallback() {
  const isLogin = typeof window !== "undefined" && window.location.pathname === "/login";
  return isLogin ? <AuthPageSkeleton /> : <WorkspaceSkeleton />;
}

function SessionRouter() {
  const { workspaceGeneration } = useAuthContext();
  useEffect(() => {
    if (workspaceGeneration) void router.navigate("/", { replace: true });
  }, [workspaceGeneration]);
  return <RouterProvider router={router} />;
}

const App = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrandingProvider>
          <Toaster>
            <SocketProvider navigate={router.navigate}>
              <Suspense fallback={<RootSuspenseFallback />}>
                <SessionRouter />
              </Suspense>
            </SocketProvider>
          </Toaster>
        </BrandingProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
