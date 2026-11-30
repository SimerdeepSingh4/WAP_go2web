import { AccountCreationFields, AccountCreationLabel, AccountCreationPassword } from "@/features/accounts/components/AccountCreationFields";
import AccountCredentialsShareDialog from "@/features/accounts/components/AccountCredentialsShareDialog";
import UsernameAvailabilityHint from "@/features/accounts/components/UsernameAvailabilityHint";
import { useUsernameAvailability } from "@/features/accounts/hooks/useUsernameAvailability";
import { isUsernameTakenError, validateAccountActionFields } from "@/features/accounts/lib/accountFormValidation";
import { accountCreationPlaceholders } from "@/features/accounts/lib/accountCredentials";
import { useState, useRef, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useAdminMutation } from "../hooks/useAdmin";
import { Field, FilterSelect, FormError } from "../../dashboard/components/shared";
import ActionReview, { ActionFormProgress, actionReviewLabel } from "@/features/dashboard/components/ActionReview";
import { readCampaignDraft, removeCampaignDraft, writeCampaignDraft } from "@/features/campaigns/lib/draftStorage";

export default function ActionForm({ title, description, action, successMessage, fields, initialValues, validate, payload, review, onClose, submitLabel = "Confirm changes", draftKey, role }) {
  const submitting = useRef(false);
  const pendingCredentials = useRef(null);
  const draftSaveTimer = useRef(null);
  const [values, setValues] = useState(initialValues);
  const [sharedCredentials, setSharedCredentials] = useState(null);
  const [draftReady, setDraftReady] = useState(!draftKey);
  const [reviewing, setReviewing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const entityName = role || (title?.toLowerCase().includes("reseller") ? "Reseller" : title?.toLowerCase().includes("user") ? "User" : "Account");
  const isAccountForm = ["createAccount", "updateAccount"].includes(action) && fields.some(field => field.key === "username");
  const editAccountId = useMemo(() => {
    if (!isAccountForm || action !== "updateAccount") return undefined;
    try { return payload?.(initialValues)?.id; } catch { return undefined; }
  }, [isAccountForm, action, payload, initialValues]);
  const usernameCheck = useUsernameAvailability({
    enabled: isAccountForm && !reviewing,
    username: values.username,
    excludeId: editAccountId,
    initialUsername: action === "updateAccount" ? initialValues?.username : "",
  });
  const mutation = useAdminMutation(action, successMessage, async (data) => {
    if (draftKey) await removeCampaignDraft(draftKey).catch(() => {});
    if (pendingCredentials.current) {
      setSharedCredentials({ ...pendingCredentials.current, result: data });
      pendingCredentials.current = null;
      return;
    }
    onClose?.(data);
  });
  useEffect(() => {
    if (!draftKey) return undefined;
    let active = true;
    readCampaignDraft(draftKey).then((draft) => {
      if (!active) return;
      if (draft?.values) {
        setValues(draft.values);
        toast.add({ title: "Unfinished report edits restored", type: "info" });
      }
      setDraftReady(true);
    }).catch(() => {
      if (active) setDraftReady(true);
    });
    return () => { active = false; };
  }, [draftKey]);
  useEffect(() => {
    if (!draftKey || !draftReady) return undefined;
    window.clearTimeout(draftSaveTimer.current);
    if (JSON.stringify(values) === JSON.stringify(initialValues)) {
      removeCampaignDraft(draftKey).catch(() => {});
      return undefined;
    }
    draftSaveTimer.current = window.setTimeout(() => {
      writeCampaignDraft(draftKey, { values }).catch(() => {});
    }, 250);
    return () => window.clearTimeout(draftSaveTimer.current);
  }, [draftKey, draftReady, values, initialValues]);
  function change(key, value) { setValues((old) => ({ ...old, [key]: value })); setErrors((old) => ({ ...old, [key]: undefined })); setError(""); mutation.reset(); }
  function handleSelectSuggestion(suggestion) {
    usernameCheck.selectSuggestion(suggestion);
    change("username", suggestion);
  }
  async function submit(event) {
    event.preventDefault();
    if (submitting.current || verifying) return;
    if (reviewing) {
      submitting.current = true;
      const body = payload(values);
      pendingCredentials.current = isAccountForm && body.password?.trim()
        ? {
            username: body.username || values.username,
            email: body.email || values.email,
            phone: body.phone ?? values.phone ?? "",
            password: body.password.trim(),
            isReset: action === "updateAccount",
          }
        : null;
      mutation.mutate(body, {
        onError: (err) => {
          if (isAccountForm && isUsernameTakenError(err)) {
            const conflict = usernameCheck.applyServerConflict(err, body.username || values.username);
            pendingCredentials.current = null;
            setReviewing(false);
            setErrors((old) => ({ ...old, username: conflict.message }));
            setError(conflict.message);
            mutation.reset();
          }
        },
        onSettled: () => { submitting.current = false; },
      });
      return;
    }
    const invalid = validateAccountActionFields(fields, values);
    let message = Object.values(invalid)[0] || validate?.(values) || "";
    if (isAccountForm && !invalid.username && String(values.username ?? "").trim()) {
      setVerifying(true);
      try {
        const result = await usernameCheck.verifyNow(values.username);
        if (!result.available) {
          invalid.username = result.message || "This username is already taken.";
          message = invalid.username;
        }
      } finally {
        setVerifying(false);
      }
    }
    setErrors(invalid); setError(message);
    if (message) { document.getElementById(`admin-${Object.keys(invalid)[0] || fields[0]?.key}`)?.focus(); toast.add({ title: "Check the form", description: message, type: "error" }); return; }
    setReviewing(true);
  }
  function renderField(field) {
    if (field.type === "checkbox") {
      return <label key={field.key} className="flex cursor-pointer items-start gap-3 self-start rounded-lg border border-input p-3 text-sm transition-colors hover:bg-muted/30">
        <input id={`admin-${field.key}`} type="checkbox" checked={Boolean(values[field.key])} onChange={(e) => change(field.key, e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
        <span className="min-w-0"><span className="block text-xs font-semibold text-foreground">{field.label}</span>{field.hint && <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{field.hint}</span>}</span>
      </label>;
    }
    const Control = isAccountForm && field.type === "password" ? AccountCreationPassword : Input;
    const isAllocationAmount = action === "allocate" && field.key === "amount";
    const isUsernameField = isAccountForm && field.key === "username";
    const hasFieldError = Boolean(errors[field.key] || (isUsernameField && usernameCheck.isTaken));
    return <Field key={field.key} id={`admin-${field.key}`} label={isAccountForm ? <AccountCreationLabel label={field.label} /> : field.label} hint={field.hint}>
        {field.options ? <FilterSelect id={`admin-${field.key}`} label={field.label} invalid={Boolean(errors[field.key])} describedBy={errors[field.key] ? `error-${field.key}` : field.hint ? `admin-${field.key}-hint` : undefined} value={values[field.key]} onChange={(value) => change(field.key, value)} options={field.options} accountSearch={field.key === "resellerId" ? { role: "Reseller" } : ["toUserId", "fromUserId", "userId"].includes(field.key) ? { active: true, purpose: "credits" } : undefined} /> : field.type === "textarea" ? <Textarea id={`admin-${field.key}`} value={values[field.key]} onChange={(e) => change(field.key, e.target.value)} maxLength={field.maxLength} aria-invalid={Boolean(errors[field.key])} aria-describedby={errors[field.key] ? `error-${field.key}` : undefined} rows={3} /> : <Control
          placeholder={isAccountForm ? accountCreationPlaceholders[field.key] : undefined}
          id={`admin-${field.key}`}
          type={field.type || "text"}
          inputMode={field.inputMode}
          min={field.min}
          step={field.step}
          value={values[field.key]}
          onWheel={isAllocationAmount ? (event) => event.currentTarget.blur() : undefined}
          onKeyDown={field.step === 1 ? (e) => { if (["e", "E", "+", "-", "."].includes(e.key)) e.preventDefault(); } : undefined}
          onChange={(e) => change(field.key, e.target.value)}
          autoComplete={field.type === "password" ? "new-password" : "off"}
          maxLength={field.maxLength}
          aria-required={field.required}
          aria-invalid={hasFieldError}
          aria-describedby={errors[field.key] ? `error-${field.key}` : field.hint ? `admin-${field.key}-hint` : undefined}
        />}
        {errors[field.key] && <p id={`error-${field.key}`} className="text-xs text-destructive" style={{ color: "var(--destructive)" }}>{errors[field.key]}</p>}
        {isUsernameField && (
          <UsernameAvailabilityHint
            check={usernameCheck}
            hasFieldError={Boolean(errors[field.key])}
            onSelectSuggestion={handleSelectSuggestion}
          />
        )}
      </Field>;
  }
  if (sharedCredentials) {
    return (
      <AccountCredentialsShareDialog
        credentials={sharedCredentials}
        onClose={() => onClose?.(sharedCredentials.result)}
      />
    );
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !mutation.isPending) onClose(); }}><DialogContent className={isAccountForm ? "account-create-dialog" : "action-dialog"} showCloseButton={!mutation.isPending}>
    <DialogHeader><DialogTitle>{reviewing ? `Review: ${title.toLowerCase()}` : title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
    <form onSubmit={submit} noValidate className={isAccountForm ? "account-create-form" : "action-dialog-form"}>
      <div className={isAccountForm ? "account-create-body" : "action-dialog-body"}>
      <ActionFormProgress reviewing={reviewing} />
      {reviewing ? <ActionReview action={action} values={values}>{review(values)}</ActionReview> : (isAccountForm ? <AccountCreationFields fields={fields} renderField={renderField} role={entityName} /> : fields.map(renderField))}
      <FormError message={error || mutation.error?.message} />
      </div>
      <div className={isAccountForm ? "account-create-footer" : "action-dialog-footer"}>{isAccountForm && <span>{action === "createAccount" ? `Review the details before creating the ${entityName.toLowerCase()}.` : "Review your changes before saving."}</span>}<div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={mutation.isPending || verifying} onClick={() => reviewing ? setReviewing(false) : onClose()}>{reviewing ? "Edit details" : "Cancel"}</Button><Button type="submit" disabled={mutation.isPending || verifying}>{mutation.isPending ? "Saving…" : verifying ? "Checking…" : reviewing ? submitLabel : isAccountForm ? `Review ${entityName.toLowerCase()}` : actionReviewLabel(action)}</Button></div></div>
    </form>
  </DialogContent></Dialog>;
}
