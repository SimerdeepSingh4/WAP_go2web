import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { leaveAccountContext, setImpersonationToken } from "@/api/sessionToken";
import { Skeleton } from "@/components/ui/skeleton";

export default function ImpersonationHandoff() {
  const { checkAuth } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState(() => window.opener ? "" : "Open this page from the account list.");

  useEffect(() => {
    const opener = window.opener;
    if (!opener) return undefined;

    let active = true;
    async function receiveSession(event) {
      if (
        event.origin !== window.location.origin ||
        event.source !== opener ||
        event.data?.type !== "FULL_ACCESS_SESSION" ||
        typeof event.data.token !== "string"
      ) return;

      window.removeEventListener("message", receiveSession);
      setImpersonationToken(event.data.token);
      try {
        const result = await checkAuth();
        const account = result.data;
        if (!active) return;
        if (!account?.isImpersonation) {
          leaveAccountContext();
          setError("The account session could not be verified. Close this tab and try again.");
          return;
        }
        navigate(account.role === "Reseller" ? "/reseller" : "/user", { replace: true });
      } catch {
        leaveAccountContext();
        if (active) setError("The account session could not be verified. Close this tab and try again.");
      }
    }

    window.addEventListener("message", receiveSession);
    opener.postMessage({ type: "FULL_ACCESS_READY" }, window.location.origin);
    return () => {
      active = false;
      window.removeEventListener("message", receiveSession);
    };
  }, [checkAuth, navigate]);

  return (
    <main className="grid min-h-screen place-items-center bg-background px-6 text-center">
      {error ? (
        <div className="max-w-md space-y-3">
          <h1 className="text-lg font-semibold text-foreground">Opening account</h1>
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
      ) : (
        <div role="status" aria-label="Loading account session" className="w-full max-w-md rounded-2xl border border-border/70 bg-card p-6 space-y-4 text-left shadow-xs">
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full shrink-0" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-3 w-52 max-w-full" />
            </div>
          </div>
          <Skeleton className="h-2.5 w-full rounded-full" />
          <p className="sr-only">Waiting for a secure account session from the manager tab…</p>
        </div>
      )}
    </main>
  );
}
