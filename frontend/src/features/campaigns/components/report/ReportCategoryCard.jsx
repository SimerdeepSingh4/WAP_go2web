import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { number } from "@/lib/format";

export default function ReportCategoryCard({ title, description, count, fieldId, onRename, renameDisabled, actions, controls, children, categoryKey, reorderHandle, dropTarget }) {
  return (
    <section data-category-key={categoryKey} className={`overflow-hidden rounded-xl border border-border bg-card ${dropTarget ? "ring-2 ring-primary" : ""}`} aria-labelledby={`${fieldId}-heading`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {reorderHandle}
          <Button type="button" variant="ghost" size="icon-xs" disabled={renameDisabled} aria-label={`Rename ${title}`} title="Rename category"
            className="shrink-0 text-muted-foreground hover:text-foreground" onClick={onRename}><Pencil className="size-3" /></Button>
          <h3 id={`${fieldId}-heading`} className="wrap-anywhere text-sm font-medium text-foreground" title={description}>{title}</h3>
          <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums">{number(count)}</span>
        </div>
        <div className="flex items-center gap-1">{actions}</div>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
          <label htmlFor={fieldId} className="text-[11px] text-muted-foreground">Phone numbers<span className="sr-only"> for {title}</span></label>
          {controls && <div className="flex flex-wrap items-center gap-2">{controls}</div>}
        </div>
        {children}
      </div>
    </section>
  );
}

export function ReportCategoryNumbers({ id, value, onChange, onPaste, hasErrors, disabled, readOnly, "aria-describedby": descriptionId }) {
  const describedBy = [hasErrors && `${id}-errors`, descriptionId].filter(Boolean).join(" ");
  return (
    <textarea
      data-slot="textarea" id={id} rows={5} value={value} onChange={onChange} onPaste={onPaste}
      disabled={disabled} readOnly={readOnly} spellCheck={false} autoCorrect="off" autoCapitalize="none" inputMode="numeric"
      placeholder="Enter one number per line, 10 to 12 digits each"
      aria-invalid={hasErrors || undefined}
      aria-describedby={describedBy || undefined}
      className="block h-36 min-h-28 max-h-64 w-full resize-y overflow-y-auto rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs leading-6 text-foreground outline-none transition-colors placeholder:font-sans placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-60 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/20"
    />
  );
}
