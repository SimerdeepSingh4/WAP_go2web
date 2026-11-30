import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, Copy, Globe, Loader2, Send, XCircle } from "lucide-react";
import {
  cancelResellerSubdomainRequest,
  requestResellerSubdomain,
} from "@/features/branding/services/branding.api.js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { FormError } from "@/features/dashboard/components/shared";
import { dateTime } from "@/lib/format";
import { cleanSubdomainInput, formatBrandingHost } from "../../../../../shared/subdomain.js";

const DOMAIN_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

export default function ResellerSubdomainRequestSection({
  branding,
  platformDomain,
  wantedSubdomain,
  onWantedSubdomainChange,
  onBrandingUpdated,
}) {
  const queryClient = useQueryClient();
  const [subdomainError, setSubdomainError] = useState("");
  const [editingChange, setEditingChange] = useState(false);
  const [copied, setCopied] = useState(false);

  const request = branding?.subdomainRequest || {};
  const requestStatus = request.status || "none";
  const isPending = requestStatus === "pending" && Boolean(request.requestedSubdomain);
  const activeSubdomain = branding?.subdomain || "";
  const showInput = !isPending && (!activeSubdomain || editingChange);

  const requestMutation = useMutation({
    mutationFn: requestResellerSubdomain,
    onSuccess: (data) => {
      queryClient.setQueryData(["resellerBranding"], data.branding);
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      onBrandingUpdated?.(data.branding);
      setSubdomainError("");
      setEditingChange(false);
      toast.add({
        title: "Subdomain request submitted",
        description: "Waiting for Super Admin approval.",
        type: "success",
      });
    },
    onError: (err) => {
      setSubdomainError(err.message || "Could not submit subdomain request.");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelResellerSubdomainRequest,
    onSuccess: (data) => {
      queryClient.setQueryData(["resellerBranding"], data.branding);
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      onBrandingUpdated?.(data.branding);
      setSubdomainError("");
      setEditingChange(false);
      onWantedSubdomainChange?.("");
      toast.add({ title: "Subdomain request cancelled", type: "info" });
    },
    onError: (err) => {
      setSubdomainError(err.message || "Could not cancel subdomain request.");
    },
  });

  function handleSubmitRequest() {
    const clean = cleanSubdomainInput(wantedSubdomain);
    setSubdomainError("");
    if (!clean) {
      setSubdomainError("Enter the subdomain name you want to request.");
      return;
    }
    if (clean.length < 3 || clean.length > 120 || !DOMAIN_HOST_PATTERN.test(clean)) {
      setSubdomainError("Use 3–120 lowercase letters, numbers, hyphens, or dots (cannot start or end with a dot or hyphen).");
      return;
    }
    if (activeSubdomain && clean === activeSubdomain) {
      setSubdomainError(`"${clean}" is already your active subdomain.`);
      return;
    }
    requestMutation.mutate(clean);
  }

  async function copyActiveUrl() {
    if (!activeSubdomain) return;
    try {
      await navigator.clipboard?.writeText(`https://${formatBrandingHost(activeSubdomain, platformDomain)}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      toast.add({ title: "Workspace URL copied", type: "success" });
    } catch {
      toast.add({ title: "Could not copy URL", type: "error" });
    }
  }

  const busy = requestMutation.isPending || cancelMutation.isPending;

  return (
    <section className="branding-section" aria-labelledby="branding-address-heading">
      <div className="branding-section-header">
        <span className="branding-section-icon"><Globe aria-hidden="true" /></span>
        <div>
          <h3 id="branding-address-heading">Workspace address</h3>
          <p>Request the subdomain your clients will use. Super Admin approves all subdomain names before they go live.</p>
        </div>
      </div>

      <div className="branding-section-body">
        {activeSubdomain && (
          <div className="branding-subdomain-status" data-state="approved">
            <div className="branding-subdomain-status-head">
              <span className="branding-subdomain-badge" data-tone="approved">
                <Check className="size-3" aria-hidden="true" />
                Approved &amp; active
              </span>
              <div className="branding-subdomain-actions">
                <Button type="button" variant="outline" size="xs" onClick={copyActiveUrl}>
                  {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                  {copied ? "Copied" : "Copy link"}
                </Button>
                {!isPending && !editingChange && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setSubdomainError("");
                      setEditingChange(true);
                    }}
                  >
                    Request change
                  </Button>
                )}
              </div>
            </div>
            <p className="branding-subdomain-url font-mono">
              https://{formatBrandingHost(activeSubdomain, platformDomain)}
            </p>
          </div>
        )}

        {isPending && (
          <div className="branding-subdomain-status" data-state="pending" role="status" aria-live="polite">
            <div className="branding-subdomain-status-head">
              <span className="branding-subdomain-badge" data-tone="pending">
                <Clock className="size-3" aria-hidden="true" />
                Waiting for subdomain name approval
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => cancelMutation.mutate()}
              >
                {cancelMutation.isPending && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                Cancel request
              </Button>
            </div>
            <p className="branding-subdomain-url font-mono">
              https://{formatBrandingHost(request.requestedSubdomain, platformDomain)}
            </p>
            <p className="branding-help">
              Submitted {request.requestedAt ? dateTime(request.requestedAt) : "just now"} · Your Super Admin has been notified and will approve or review this subdomain request.
            </p>
          </div>
        )}

        {requestStatus === "rejected" && request.requestedSubdomain && (
          <div className="branding-subdomain-status" data-state="rejected" role="status">
            <div className="branding-subdomain-status-head">
              <span className="branding-subdomain-badge" data-tone="rejected">
                <XCircle className="size-3" aria-hidden="true" />
                Request not approved
              </span>
            </div>
            <p className="branding-help">
              Requested address <span className="font-mono text-foreground">{formatBrandingHost(request.requestedSubdomain, platformDomain)}</span> was rejected
              {request.reviewedAt ? ` on ${dateTime(request.reviewedAt)}` : ""}.
              {request.rejectionReason ? ` Reason: ${request.rejectionReason}` : " Try requesting a different name below."}
            </p>
          </div>
        )}

        {showInput && (
          <div className="branding-field">
            <label htmlFor="reseller-subdomain">
              {activeSubdomain ? "New subdomain request" : "Requested subdomain"}
            </label>
            <div className="branding-address">
              <span>https://</span>
              <Input
                id="reseller-subdomain"
                placeholder="yourbrand.com"
                value={wantedSubdomain}
                disabled={busy}
                onChange={(e) => {
                  setSubdomainError("");
                  onWantedSubdomainChange?.(cleanSubdomainInput(e.target.value));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSubmitRequest();
                  }
                }}
                maxLength={120}
                className="font-mono text-sm focus-visible:ring-0 focus-visible:outline-none"
                aria-describedby="branding-address-help"
                aria-invalid={Boolean(subdomainError) || undefined}
              />
            </div>
            <p id="branding-address-help" className="branding-help">
              Your request will go to Super Admin for review and approval.
            </p>
            <FormError message={subdomainError} />
            <div className="branding-subdomain-submit">
              {editingChange && activeSubdomain && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setEditingChange(false);
                    setSubdomainError("");
                    onWantedSubdomainChange?.("");
                  }}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={busy || !String(wantedSubdomain || "").trim()}
                onClick={handleSubmitRequest}
              >
                {requestMutation.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                {requestMutation.isPending ? "Submitting…" : "Submit request"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
