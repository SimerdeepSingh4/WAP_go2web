import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Globe, Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import UserAvatar from "@/features/accounts/components/UserAvatar";
import { reviewSubdomainRequest } from "@/features/branding/services/branding.api.js";
import { dateTime } from "@/lib/format";
import { formatBrandingHost } from "../../../../../shared/subdomain.js";

function RequestIdentity({ account }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <UserAvatar user={account} className="size-9 shrink-0" />
      <div className="min-w-0">
        <p className="wrap-anywhere text-sm font-semibold text-foreground">{account.username}</p>
        {account.email && <p className="wrap-anywhere text-xs text-muted-foreground">{account.email}</p>}
      </div>
    </div>
  );
}

export function SubdomainRequestDialog({ account, onClose }) {
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const request = account?.whiteLabel?.subdomainRequest;
  const requested = request?.requestedSubdomain;
  const current = account?.whiteLabel?.subdomain;
  const pending = Boolean(requested && request.status === "pending");
  const outcome = { approved: "Approved", rejected: "Rejected" }[request?.status];
  const mutation = useMutation({
    mutationFn: () => reviewSubdomainRequest(account._id || account.id, {
      decision: rejecting ? "reject" : "approve",
      rejectionReason: rejecting ? reason.trim() : undefined,
    }),
    onSuccess: async (data) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin"] }),
        queryClient.invalidateQueries({ queryKey: ["authUser"] }),
        queryClient.invalidateQueries({ queryKey: ["resellerBranding"] }),
        queryClient.invalidateQueries({ queryKey: ["subdomain-branding"] }),
      ]);
      toast.add({ title: data?.message || "Subdomain request updated", type: "success" });
      onClose();
    },
  });

  function changeDecision(next) {
    mutation.reset();
    setRejecting(next);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !mutation.isPending) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" showCloseButton={!mutation.isPending}>
        <DialogHeader className="pr-7">
          <DialogTitle>{pending ? (rejecting ? "Reject white-label request" : "Review white-label request") : "White-label request"}</DialogTitle>
          <DialogDescription>
            {pending
              ? (rejecting ? "The reseller will receive your decision." : "Approval activates the requested address for this reseller.")
              : outcome ? `This request has already been ${outcome.toLowerCase()}.` : "There is no pending request for this reseller."}
          </DialogDescription>
        </DialogHeader>

        {account && <RequestIdentity account={account} />}

        {requested && (
          <dl className="divide-y divide-border rounded-xl border border-border bg-muted/30 px-3.5">
            {pending && current && (
              <div className="space-y-1 py-2.5">
                <dt className="text-xs text-muted-foreground">Current address</dt>
                <dd className="wrap-anywhere font-mono text-xs">{formatBrandingHost(current)}</dd>
              </div>
            )}
            <div className="space-y-1 py-2.5">
              <dt className="text-xs font-medium text-muted-foreground">Requested address</dt>
              <dd className="wrap-anywhere font-mono text-sm font-semibold">{formatBrandingHost(requested)}</dd>
              {request.requestedAt && <dd className="text-xs text-muted-foreground">Submitted <time dateTime={request.requestedAt}>{dateTime(request.requestedAt)}</time></dd>}
            </div>
            {outcome && (request.reviewedAt || request.rejectionReason) && (
              <div className="space-y-1 py-2.5">
                <dt className="text-xs text-muted-foreground">Review details</dt>
                {request.reviewedAt && <dd className="text-xs text-muted-foreground"><time dateTime={request.reviewedAt}>{dateTime(request.reviewedAt)}</time></dd>}
                {request.rejectionReason && <dd className="wrap-anywhere whitespace-pre-wrap text-sm">{request.rejectionReason}</dd>}
              </div>
            )}
          </dl>
        )}

        {pending && rejecting && (
          <div className="space-y-1.5">
            <label htmlFor="subdomain-rejection-reason" className="block text-sm font-medium">Reason <span className="font-normal text-muted-foreground">(optional)</span></label>
            <Textarea
              id="subdomain-rejection-reason"
              aria-describedby="subdomain-rejection-note"
              disabled={mutation.isPending}
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p id="subdomain-rejection-note" className="text-xs text-muted-foreground">The reseller will see this reason.</p>
          </div>
        )}

        {mutation.isError && <p role="alert" className="wrap-anywhere text-sm text-destructive">{mutation.error.message}</p>}

        <DialogFooter>
          {!pending ? (
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
          ) : rejecting ? (
            <>
              <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => changeDecision(false)}>Back</Button>
              <Button type="button" variant="destructive" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
                {mutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                {mutation.isPending ? "Rejecting…" : "Reject request"}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => changeDecision(true)}><X aria-hidden="true" />Reject</Button>
              <Button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
                {mutation.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
                {mutation.isPending ? "Approving…" : "Approve request"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function SubdomainRequestsPanel({ resellers, onReview }) {
  const pending = resellers
    .filter(({ whiteLabel }) => whiteLabel?.subdomainRequest?.status === "pending" && whiteLabel.subdomainRequest.requestedSubdomain)
    .sort((left, right) => (Date.parse(right.whiteLabel.subdomainRequest.requestedAt) || 0) - (Date.parse(left.whiteLabel.subdomainRequest.requestedAt) || 0));

  if (!pending.length) return null;

  return (
    <section aria-labelledby="subdomain-requests-title" className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
      <header className="flex flex-wrap items-center gap-2.5 border-b border-border bg-violet-50/60 px-4 py-3 dark:bg-violet-950/25">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-900/60 dark:text-violet-300">
          <Globe className="size-[18px]" aria-hidden="true" />
        </span>
        <h2 id="subdomain-requests-title" className="text-sm font-semibold">White-label requests</h2>
        <Badge variant="outline" className="border-violet-200 bg-card text-violet-700 dark:border-violet-800 dark:text-violet-300">{pending.length} pending</Badge>
      </header>

      <ul className="divide-y divide-border">
        {pending.map((account) => {
          const { requestedSubdomain, requestedAt } = account.whiteLabel.subdomainRequest;
          return (
            <li key={account._id || account.id} className="grid gap-3 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_auto] md:items-center">
              <RequestIdentity account={account} />
              <div className="min-w-0 space-y-1">
                <p className="wrap-anywhere font-mono text-xs font-medium text-foreground">{formatBrandingHost(requestedSubdomain)}</p>
                {requestedAt && <p className="text-xs text-muted-foreground">Submitted <time dateTime={requestedAt}>{dateTime(requestedAt)}</time></p>}
              </div>
              <Button type="button" variant="outline" size="sm" aria-label={`Review request from ${account.username}`} onClick={() => onReview(account)} className="justify-between md:justify-center">
                Review request<ArrowUpRight aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
