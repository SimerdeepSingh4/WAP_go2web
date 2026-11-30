import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, Globe, Loader2, X } from "lucide-react";
import { reviewSubdomainRequest } from "@/features/branding/services/branding.api.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { dateTime } from "@/lib/format";

const PLATFORM_DOMAIN = "panel.ddsoftware.in";

function useReviewSubdomainMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ resellerId, decision, rejectionReason }) =>
      reviewSubdomainRequest(resellerId, { decision, rejectionReason }),
    onSuccess: async (data) => {
      toast.add({
        title: data?.message || "Subdomain request updated",
        type: "success",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin"] }),
        queryClient.invalidateQueries({ queryKey: ["authUser"] }),
        queryClient.invalidateQueries({ queryKey: ["resellerBranding"] }),
        queryClient.invalidateQueries({ queryKey: ["subdomain-branding"] }),
      ]);
    },
    onError: (err) => {
      toast.add({
        title: "Could not review subdomain request",
        description: err.message,
        type: "error",
      });
    },
  });
}

function SubdomainRequestRow({ account, onOpenAccount, compact = false }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const reviewMutation = useReviewSubdomainMutation();

  const request = account.whiteLabel?.subdomainRequest || {};
  const requested = request.requestedSubdomain;
  if (request.status !== "pending" || !requested) return null;

  const accountId = account._id || account.id;
  const busy = reviewMutation.isPending;

  return (
    <div className={compact ? "space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/5 p-3 text-xs" : "flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between"}>
      <div className="min-w-0 space-y-1">
        {!compact && (
          <div className="flex flex-wrap items-center gap-2">
            {onOpenAccount ? (
              <button
                type="button"
                className="font-semibold text-sm text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:text-primary"
                onClick={() => onOpenAccount(account)}
              >
                {account.username}
              </button>
            ) : (
              <span className="font-semibold text-sm text-foreground">{account.username}</span>
            )}
            <span className="text-xs text-muted-foreground">{account.email}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1 border-amber-500/40 bg-amber-500/10 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            <Clock className="size-3" aria-hidden="true" />
            Pending approval
          </Badge>
          <span className="font-mono text-xs font-semibold text-foreground break-all">
            https://{requested}.{PLATFORM_DOMAIN}
          </span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {request.requestedAt ? `Requested ${dateTime(request.requestedAt)}` : "Requested recently"}
          {account.whiteLabel?.subdomain ? ` · Replaces ${account.whiteLabel.subdomain}.${PLATFORM_DOMAIN}` : ""}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {rejecting ? (
          <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <Input
              aria-label={`Rejection reason for ${account.username}`}
              placeholder="Reason (optional)"
              value={reason}
              maxLength={300}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              className="h-8 w-44 text-xs"
            />
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => reviewMutation.mutate({ resellerId: accountId, decision: "reject", rejectionReason: reason.trim() })}
            >
              {busy ? <Loader2 className="size-3 animate-spin" /> : "Confirm reject"}
            </Button>
            <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => { setRejecting(false); setReason(""); }}>
              Cancel
            </Button>
          </div>
        ) : (
          <>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              className="border-rose-500/30 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
              onClick={() => setRejecting(true)}
            >
              <X className="size-3.5" aria-hidden="true" />
              Reject
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => reviewMutation.mutate({ resellerId: accountId, decision: "approve" })}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
              Approve
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function ResellerSubdomainReviewBox({ account }) {
  if (!account || account.role !== "Reseller") return null;
  if (account.whiteLabel?.subdomainRequest?.status !== "pending") return null;
  return <SubdomainRequestRow account={account} compact />;
}

export default function SubdomainRequestsPanel({ resellers = [], onOpenAccount }) {
  const pending = resellers.filter(
    (account) =>
      account.role === "Reseller" &&
      account.whiteLabel?.subdomainRequest?.status === "pending" &&
      account.whiteLabel?.subdomainRequest?.requestedSubdomain
  );

  if (!pending.length) return null;

  return (
    <section
      aria-label="Pending subdomain requests"
      className="space-y-3 rounded-2xl border border-amber-500/35 bg-amber-500/5 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <Globe className="size-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Subdomain approval requests ({pending.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              Approve or reject reseller workspace subdomain requests before they go live.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        {pending.map((account) => (
          <SubdomainRequestRow
            key={account._id || account.id}
            account={account}
            onOpenAccount={onOpenAccount}
          />
        ))}
      </div>
    </section>
  );
}
