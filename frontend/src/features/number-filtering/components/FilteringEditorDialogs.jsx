import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DataTable } from "@/features/dashboard/components/shared";
import { number } from "@/lib/format";
import { isFilteringCategoryLabel, isFilteringDuplicateCategory, MAX_FILTERING_CATEGORY_LABEL } from "../../../../../shared/numberFiltering.js";
import FilteringNumberActions from "./FilteringNumberActions";

const rowColumns = [
  { key: "rowNumber", label: "Original row", render: row => number(row.rowNumber) },
  { key: "phoneNumber", label: "Phone number", render: row => <span className="font-mono">{row.phoneNumber}</span> },
];
const changeColumns = [
  ...rowColumns,
  { key: "previous", label: "Before", render: row => row.previous || "Unassigned" },
  { key: "current", label: "After", render: row => row.current || "Unassigned" },
];

export function FilteringMissingRowsDialog({ rows, hasErrors, onClose }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85dvh] gap-4 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rows.length ? "Unassigned numbers" : hasErrors ? "Category check" : "All numbers are assigned"}</DialogTitle>
          <DialogDescription>{rows.length
            ? `${number(rows.length)} original rows still need a result category.`
            : hasErrors ? "All original rows are assigned. Fix the highlighted lines before saving." : "Every original row has a result category."}</DialogDescription>
        </DialogHeader>
        {rows.length > 0 && <>
          <DataTable columns={rowColumns} rows={rows} caption="Unassigned original rows" pageSize={10} compact />
          <div><FilteringNumberActions numbers={rows.map(row => row.phoneNumber).join("\n")} copyLabel="Copy missing numbers" /></div>
        </>}
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Back to categories</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FilteringCategoryDialog({ category, categories, disabled, onSave, onClose }) {
  const id = useId();
  const nameInput = useRef(null);
  const [name, setName] = useState(category?.label ?? "");
  const label = name.trim();
  const otherCategories = categories.filter(item => item.id !== category?.id);
  const duplicate = otherCategories.some(item => item.label.toLowerCase() === label.toLowerCase());
  const duplicateRoleInUse = isFilteringDuplicateCategory(label) && otherCategories.some(item => isFilteringDuplicateCategory(item.label));
  const error = duplicate ? "A category with this name already exists."
    : duplicateRoleInUse ? "Rename the current Duplicates category first." : "";
  const canSave = !disabled && isFilteringCategoryLabel(label) && !error;

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent initialFocus={nameInput} className="gap-0 overflow-hidden rounded-2xl p-0 [&>[data-slot=dialog-close]]:right-3 [&>[data-slot=dialog-close]]:top-3">
        <DialogHeader className="gap-1.5 px-5 pt-5 pr-12">
          <DialogTitle className="text-base font-semibold leading-6">{category ? "Rename category" : "Add result category"}</DialogTitle>
          <DialogDescription className="text-xs leading-5">The requester will see this name in the report.</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => { event.preventDefault(); if (canSave) onSave(label); }}>
          <div className="space-y-2 px-5 py-5">
            <label className="block text-xs font-medium text-foreground" htmlFor={id}>Category name</label>
            <Input
              id={id}
              ref={nameInput}
              className={"h-10 bg-background px-3 [@media(forced-colors:none)]:focus-visible:outline-none! focus-visible:ring-1 focus-visible:ring-ring " +
                "aria-invalid:ring-0 aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:ring-1 aria-invalid:focus-visible:ring-destructive"}
              value={name}
              onChange={event => setName(event.target.value)}
              maxLength={MAX_FILTERING_CATEGORY_LABEL}
              autoComplete="off"
              placeholder="e.g. Check later"
              required
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? `${id}-error` : undefined}
            />
            {error && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error}</p>}
          </div>
          <DialogFooter className="m-0 flex-row flex-wrap justify-end rounded-none bg-muted/30 px-5 py-3.5">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" disabled={!canSave}>{category ? "Apply name" : "Add category"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FilteringReviewChanges({ changes }) {
  if (!changes.length) return <p className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground">No result changes since the last publication.</p>;
  return (
    <details className="rounded-lg border border-border bg-card p-3">
      <summary className="cursor-pointer text-sm font-medium">{number(changes.length)} {changes.length === 1 ? "row changed" : "rows changed"} since the last publication</summary>
      <div className="mt-3"><DataTable columns={changeColumns} rows={changes} caption="Changes since the last publication" compact /></div>
    </details>
  );
}
