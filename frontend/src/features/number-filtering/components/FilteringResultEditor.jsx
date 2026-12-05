import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, CircleAlert, ListChecks, Loader2, Plus, RotateCcw, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useAuth } from "@/features/auth/hooks/useAuth";
import OriginalUploadPreview from "@/features/campaigns/components/report/OriginalUploadPreview";
import ReportCategoryCard, { ReportCategoryNumbers } from "@/features/campaigns/components/report/ReportCategoryCard";
import { readCampaignDraft, removeCampaignDraft, writeCampaignDraft } from "@/features/campaigns/lib/draftStorage";
import OverviewMetricCards from "@/features/dashboard/components/OverviewMetricCards";
import { FormError } from "@/features/dashboard/components/shared";
import { number } from "@/lib/format";
import { FILTERING_RESULT_CATEGORIES, MAX_FILTERING_CATEGORIES, filteringRequestReference, matchCategorizedFilteringResults } from "../../../../../shared/numberFiltering.js";
import { useSaveFilteringResults } from "../hooks/useNumberFiltering";
import { filteringReportChanges, getPublishedFilteringResults, getSubmittedFilteringRows, makeEditorCategories, pasteFilteringNumbers } from "../lib/filteringEditor";
import { FilteringCategoryDialog, FilteringMissingRowsDialog, FilteringReviewChanges } from "./FilteringEditorDialogs";
import FilteringExcelButton from "./FilteringExcelButton";
import FilteringNumberActions from "./FilteringNumberActions";
import FilteringPublishedResults from "./FilteringPublishedResults";

const presetIds = new Set(FILTERING_RESULT_CATEGORIES.map(category => category.id));

export default function FilteringResultEditor({ request, onPublished }) {
  const idPrefix = useId();
  const { user } = useAuth();
  const accountId = user?.id || user?._id;
  const draftKey = accountId ? `filtering-report:${accountId}:${request.id}` : null;
  const draftQueue = useRef(Promise.resolve());
  const [draftReady, setDraftReady] = useState(false);
  const [edit, setEdit] = useState(null);
  const [review, setReview] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [checking, setChecking] = useState(false);
  const [categoryDialog, setCategoryDialog] = useState(null);
  const [pasteFeedback, setPasteFeedback] = useState(null);
  const pasteToast = useRef(null);
  const reviewHeading = useRef(null);
  const mutation = useSaveFilteringResults();
  const submittedRows = useMemo(() => getSubmittedFilteringRows(request), [request]);
  const initial = useMemo(() => makeEditorCategories(request, submittedRows), [request, submittedRows]);
  const categories = edit?.categories ?? review?.categories ?? initial;
  const revision = edit?.revision ?? review?.revision ?? request.revision;
  const stale = revision !== request.revision;
  const unsaved = Boolean(edit && (stale || JSON.stringify(categories) !== JSON.stringify(initial)));
  const preview = useMemo(() => matchCategorizedFilteringResults(categories, submittedRows), [categories, submittedRows]);
  const { counts, missing } = useMemo(() => {
    const assigned = new Set();
    const totals = new Map();
    for (const row of preview.rows) {
      assigned.add(row.rowNumber);
      totals.set(row.category, (totals.get(row.category) || 0) + 1);
    }
    return { counts: totals, missing: submittedRows.filter(row => !assigned.has(row.rowNumber)) };
  }, [preview.rows, submittedRows]);
  const changes = useMemo(() => (
    review && request.publishedAt ? filteringReportChanges(getPublishedFilteringResults(request), preview) : []
  ), [review, request, preview]);
  const readOnly = !draftReady || mutation.isPending || stale;
  const hasErrors = Boolean(preview.error || preview.invalidCount);
  const canSave = !readOnly && !hasErrors;
  const draft = { categories, revision };

  useEffect(() => {
    let active = true;
    const restore = draftKey ? readCampaignDraft(draftKey) : Promise.resolve(null);
    restore.then(saved => {
      if (!active || !Array.isArray(saved?.categories) || !Number.isSafeInteger(saved.revision)) return;
      setEdit(saved);
      toast.add({ title: "Unsaved changes restored", type: "info" });
    }).catch(() => {}).finally(() => { if (active) setDraftReady(true); });
    return () => { active = false; };
  }, [draftKey]);

  useEffect(() => {
    if (!draftReady || !draftKey) return;
    draftQueue.current = draftQueue.current.then(() => (
      unsaved ? writeCampaignDraft(draftKey, edit) : removeCampaignDraft(draftKey)
    )).catch(() => {});
  }, [draftReady, draftKey, edit, unsaved]);

  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  useEffect(() => () => {
    if (pasteToast.current) toast.close(pasteToast.current);
  }, []);

  function clearPasteFeedback() {
    if (pasteToast.current) toast.close(pasteToast.current);
    pasteToast.current = null;
    setPasteFeedback(null);
  }

  function updateCategories(update) {
    clearPasteFeedback();
    setEdit(previous => ({
      revision: previous?.revision ?? request.revision,
      categories: update(previous?.categories ?? initial),
    }));
  }

  function handleCategoryPaste(event, category) {
    if (readOnly) return;
    const field = event.currentTarget;
    const result = pasteFilteringNumbers(categories, category.id, event.clipboardData.getData("text/plain"),
      field.selectionStart, field.selectionEnd, submittedRows, preview);
    if (!result) return;

    event.preventDefault();
    clearPasteFeedback();
    const { error, issues, rejectedCount } = result;
    if (error || rejectedCount) setPasteFeedback({ categoryId: category.id, error, issues, rejectedCount, applied: Boolean(result.categories) });
    if (!result.categories) return;

    setEdit({ revision, categories: result.categories });
    requestAnimationFrame(() => {
      if (document.activeElement === field) field.setSelectionRange(result.cursor, result.cursor);
    });
    const count = result.movedCount || result.addedCount;
    const verb = result.movedCount ? "Moved" : "Added";
    pasteToast.current = toast.add({
      title: `${verb} ${number(count)} ${count === 1 ? "row" : "rows"} to ${category.label}`,
      type: "success",
      timeout: 10_000,
      actionProps: {
        children: "Undo",
        onClick: () => {
          setEdit(previous => previous?.categories === result.categories ? edit : previous);
          clearPasteFeedback();
        },
      },
    });
  }

  function saveCategory(label) {
    if (categoryDialog.category) {
      const { id } = categoryDialog.category;
      updateCategories(previous => previous.map(category => category.id === id ? { ...category, label } : category));
    } else {
      const id = `category-${globalThis.crypto?.randomUUID?.() || Date.now()}`;
      updateCategories(previous => [...previous, { id, label, numbers: "" }]);
    }
    setCategoryDialog(null);
  }

  function reset() {
    clearPasteFeedback();
    setEdit(null);
    setReview(null);
    setConfirmation(null);
    mutation.reset();
    toast.add({ title: "Saved results restored", type: "info" });
  }

  function save(action) {
    const mode = action === "review" ? "draft" : action;
    if (readOnly || (mode !== "close" && !canSave)) return;
    clearPasteFeedback();
    mutation.mutate({ id: request.id, revision, mode, ...(mode === "close" ? {} : { categories }) }, {
      onSuccess: ({ data: saved }) => {
        setEdit(null);
        setConfirmation(null);
        if (action === "review") setReview({ revision: saved.revision, categories });
        else {
          setReview(null);
          if (mode === "publish") onPublished?.();
          toast.add({ title: { draft: "Draft saved", publish: request.publishedAt ? "Results updated" : "Results published", close: "Request closed" }[mode], type: "success" });
        }
      },
    });
  }

  const publishLabel = request.publishedAt ? "Update results" : "Publish results";
  const resetDialog = confirmation === "reset";
  const closingRequest = confirmation === "close";
  const originalUpload = (
    <OriginalUploadPreview numbers={request.submittedNumbers} count={request.submittedRowCount} actions={request.submittedNumbers && (
      <FilteringNumberActions numbers={request.submittedNumbers} csvRows={submittedRows} fileName={`${filteringRequestReference(request.id)}-uploaded.csv`} />
    )} />
  );

  return (
    <section className="min-w-0 space-y-4" data-tour="number-filtering-results" aria-labelledby="filtering-result-editor-title">
      {stale && <div className="flex flex-wrap items-center gap-2">
        <FormError message="Another review changed this request. Load the latest draft before saving." />
        <Button type="button" variant="outline" onClick={() => setConfirmation("reset")}>Load latest draft</Button>
      </div>}
      {mutation.isError && !confirmation && <FormError message={mutation.error.message} />}
      {review ? (
        <div className="space-y-4">
          <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
            <div>
              <h2 id="filtering-result-editor-title" ref={reviewHeading} tabIndex={-1} className="text-base font-semibold">Review filtering report</h2>
              <p className="mt-1 text-xs text-muted-foreground">Check what the requester will see before publishing.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={mutation.isPending} onClick={() => { setReview(null); mutation.reset(); }}><ArrowLeft />Back to categories</Button>
              <Button type="button" size="sm" disabled={!canSave} onClick={() => setConfirmation("publish")}><CheckCircle2 />{publishLabel}</Button>
            </div>
          </header>
          {missing.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/25 dark:text-amber-200">
            <p>{number(missing.length)} {missing.length === 1 ? "row is" : "rows are"} unassigned and will be left out of the published report.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setChecking(true)}>View unassigned</Button>
          </div>}
          {request.publishedAt && <FilteringReviewChanges changes={changes} />}
          <FilteringPublishedResults request={{ ...request, publishedResults: preview }} draft={draft} exportDisabled={!canSave} />
          {originalUpload}
        </div>
      ) : (
        <>
          <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label="Filtering report controls">
            <header className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <h2 id="filtering-result-editor-title" className="text-base font-semibold">Filtering report</h2>
                {unsaved && <p role="status" className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">Unsaved changes</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <FilteringExcelButton id={request.id} draft={draft} disabled={!canSave} />
                <Button type="button" variant="ghost" size="sm" disabled={!unsaved || mutation.isPending} onClick={() => setConfirmation("reset")}><RotateCcw />Reset to saved</Button>
                <Button type="button" variant="outline" size="sm" disabled={!canSave} onClick={() => save("draft")}>Save draft</Button>
                <Button type="button" size="sm" disabled={!canSave} onClick={() => save("review")}>
                  {mutation.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}Save &amp; review
                </Button>
              </div>
            </header>
            <div className="border-t border-border bg-muted/15 p-3">
              <OverviewMetricCards columns={3} className="overview-metrics-compact" label="Number assignment summary" items={[
                { label: "Submitted", value: submittedRows.length, icon: Users, accent: true },
                { label: "Assigned", value: preview.rows.length, icon: CheckCircle2 },
                { label: "Unassigned", value: missing.length, icon: CircleAlert },
              ]} />
            </div>
          </section>
          {originalUpload}
          {hasErrors && <FormError message={preview.error || "Fix the highlighted lines before saving."} />}
          <div className="report-category-grid grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <div className="col-span-full flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">Recipient categories</h2>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setChecking(true)}><ListChecks className="size-3.5" />Check categories</Button>
                <Button type="button" variant="outline" size="sm" disabled={readOnly || categories.length >= MAX_FILTERING_CATEGORIES} onClick={() => setCategoryDialog({ category: null })}><Plus className="size-3.5" />Add category</Button>
              </div>
            </div>
            {categories.map(category => {
              const fieldId = `${idPrefix}-${category.id}`;
              const errors = preview.issues.filter(issue => issue.categoryId === category.id);
              const feedback = pasteFeedback?.categoryId === category.id ? pasteFeedback : null;
              const custom = !presetIds.has(category.id);
              return (
                <ReportCategoryCard
                  key={category.id}
                  title={category.label}
                  count={counts.get(category.id) || 0}
                  fieldId={fieldId}
                  renameDisabled={readOnly}
                  onRename={() => setCategoryDialog({ category })}
                  actions={<>
                    <FilteringNumberActions numbers={category.numbers.trim()} compact />
                    {custom && !category.numbers.trim() && <Button type="button" variant="ghost" size="icon-xs" disabled={readOnly} aria-label={`Remove ${category.label}`}
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => updateCategories(previous => previous.filter(item => item.id !== category.id))}><Trash2 className="size-3.5" /></Button>}
                  </>}
                >
                  <ReportCategoryNumbers
                    id={fieldId} readOnly={readOnly} hasErrors={errors.length > 0}
                    value={category.numbers}
                    aria-describedby={feedback ? `${fieldId}-paste` : undefined}
                    onPaste={event => handleCategoryPaste(event, category)}
                    onChange={event => {
                      const numbers = event.target.value;
                      updateCategories(previous => previous.map(item => item.id === category.id ? { ...item, numbers } : item));
                    }}
                  />
                  {errors.length > 0 && <ul id={`${fieldId}-errors`} className="mt-2 space-y-1 text-xs text-destructive">
                    {errors.map(issue => <li key={issue.lineNumber}>Line {issue.lineNumber} · {issue.message}</li>)}
                  </ul>}
                  {feedback && <div id={`${fieldId}-paste`} role="status" className="space-y-1 text-xs text-destructive">
                    {feedback.error ? <p>{feedback.error}</p> : <>
                      <p>{feedback.applied ? `${number(feedback.rejectedCount)} ${feedback.rejectedCount === 1 ? "line was" : "lines were"} skipped.` : "Nothing was pasted. Check the lines below."}</p>
                      <ul className="space-y-1">
                        {feedback.issues.map(issue => <li key={issue.lineNumber}>Line {issue.lineNumber} · {issue.message}</li>)}
                      </ul>
                      {feedback.rejectedCount > feedback.issues.length && <p>{number(feedback.rejectedCount - feedback.issues.length)} more rejected lines.</p>}
                    </>}
                  </div>}
                </ReportCategoryCard>
              );
            })}
          </div>
          {request.status !== "CLOSED" && (
            <footer className="flex justify-end border-t border-border pt-3">
              <Button type="button" variant="ghost" size="sm" disabled={readOnly} onClick={() => setConfirmation("close")}>Close request</Button>
            </footer>
          )}
        </>
      )}

      {checking && <FilteringMissingRowsDialog rows={missing} hasErrors={hasErrors} onClose={() => setChecking(false)} />}
      {categoryDialog && <FilteringCategoryDialog category={categoryDialog.category} categories={categories} disabled={readOnly} onSave={saveCategory} onClose={() => setCategoryDialog(null)} />}
      {confirmation && <Dialog open onOpenChange={open => {
        if (!open && !mutation.isPending) { setConfirmation(null); mutation.reset(); }
      }}>
        <DialogContent showCloseButton={!mutation.isPending}>
          <DialogHeader>
            <DialogTitle>{resetDialog ? "Reset to saved results?" : closingRequest ? "Close this request?" : `${publishLabel}?`}</DialogTitle>
            <DialogDescription>{resetDialog ? "Your unsaved changes will be discarded." : closingRequest ? "The requester can still open any published results."
              : `The requester will see ${number(preview.rows.length)} categorized rows. Billing is based on all submitted rows.`}</DialogDescription>
          </DialogHeader>
          {confirmation === "publish" && missing.length > 0 && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/25 dark:text-amber-200">
            {number(missing.length)} {missing.length === 1 ? "unassigned row will" : "unassigned rows will"} be left out. Publish only if this is intentional.
          </p>}
          {mutation.isError && <FormError message={mutation.error.message} />}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => { setConfirmation(null); mutation.reset(); }}>Back</Button>
            <Button type="button" disabled={mutation.isPending || (!resetDialog && (readOnly || (!closingRequest && !canSave)))} onClick={() => resetDialog ? reset() : save(confirmation)}>
              {mutation.isPending ? "Saving…" : resetDialog ? "Reset to saved" : closingRequest ? "Close request" : publishLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </section>
  );
}
