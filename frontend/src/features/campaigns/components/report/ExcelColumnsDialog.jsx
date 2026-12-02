import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Columns3, Download, FileSpreadsheet, Loader2, Plus, Trash2 } from "lucide-react";
import { defaultExcelColumns, MAX_EXCEL_COLUMNS, normalizeExcelColumns } from "@campaign-sheet";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

export default function ExcelColumnsDialog({ columns, value, onChange, disabled, onDownload, isDownloading, downloadDisabled }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState([]);
  const nextTextId = useRef(0);
  const menuTrigger = useRef(null);
  const defaults = defaultExcelColumns(columns);
  const defaultLabels = new Map(defaults.map(({ id, label }) => [id, label]));
  const hasVisibleColumn = draft.some(({ hidden }) => !hidden);
  const canApply = hasVisibleColumn && draft.every(({ label }) => label.trim());

  function handleOpenChange(nextOpen) {
    if (nextOpen) setDraft(normalizeExcelColumns(value, columns));
    setOpen(nextOpen);
  }

  function updateColumn(id, changes) {
    setDraft((current) => current.map((column) => column.id === id ? { ...column, ...changes } : column));
  }

  function moveColumn(index, direction) {
    setDraft((current) => {
      const next = [...current];
      [next[index], next[index + direction]] = [next[index + direction], next[index]];
      return next;
    });
  }

  function addColumn() {
    const id = `text:${Date.now()}-${nextTextId.current++}`;
    setDraft((current) => [...current, { id, label: "", hidden: false, text: "" }]);
  }

  function apply() {
    const layout = normalizeExcelColumns(draft, columns);
    onChange(JSON.stringify(layout) === JSON.stringify(defaults) ? null : layout);
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger render={<Button ref={menuTrigger} type="button" variant="outline" size="sm" disabled={disabled} aria-busy={isDownloading} />}>
          {isDownloading ? <Loader2 className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />}
          Excel
          <ChevronDown className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-40">
          <DropdownMenuItem onClick={onDownload} disabled={isDownloading || downloadDisabled}>
            <Download aria-hidden="true" /> Download Excel
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => handleOpenChange(true)}>
            <Columns3 aria-hidden="true" /> Excel columns
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DialogContent finalFocus={menuTrigger} className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="gap-1.5 px-5 pt-5 pr-12 pb-4">
          <DialogTitle>Excel columns</DialogTitle>
          <DialogDescription className="text-xs leading-5">Rename or reorder columns on All recipients and category detail worksheets. Uncheck any column to hide it.</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 space-y-3 overflow-y-auto border-y border-border px-4 py-3 sm:px-5">
          <ul aria-label="Excel columns in export order" className="space-y-2">
            {draft.map(({ id, label, hidden, text }, index) => {
              const sourceLabel = defaultLabels.get(id);
              const name = label.trim() || "new column";
              return (
                <li key={id} className="rounded-lg border border-border bg-background p-2">
                  <div className="flex items-center gap-2">
                    <label className="flex size-7 shrink-0 cursor-pointer items-center justify-center" title={hidden ? "Include in Excel" : "Hide from Excel"}>
                      <input
                        type="checkbox"
                        checked={!hidden}
                        aria-label={`Include ${name} in Excel`}
                        onChange={(event) => updateColumn(id, { hidden: !event.target.checked })}
                        className="size-4 accent-primary"
                      />
                    </label>
                    <Input
                      className="h-8 min-w-0 flex-1 text-xs"
                      aria-label={sourceLabel ? `Header for ${sourceLabel}` : "Custom column header"}
                      placeholder={sourceLabel || "Column header"}
                      value={label}
                      maxLength={80}
                      onChange={(event) => updateColumn(id, { label: event.target.value })}
                      autoFocus={!sourceLabel && !label}
                    />
                    <div className="flex shrink-0 items-center">
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${name} up`} title="Move up" disabled={index === 0} onClick={() => moveColumn(index, -1)}><ArrowUp className="size-3.5" /></Button>
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${name} down`} title="Move down" disabled={index === draft.length - 1} onClick={() => moveColumn(index, 1)}><ArrowDown className="size-3.5" /></Button>
                      {text !== undefined && <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${name}`} title="Remove column" onClick={() => setDraft((current) => current.filter((column) => column.id !== id))}><Trash2 className="size-3.5" /></Button>}
                    </div>
                  </div>
                  {text !== undefined && (
                    <div className="mt-2 pl-9">
                      <Input
                        className="h-8 text-xs"
                        aria-label={`Value for every row in ${name}`}
                        placeholder="Value for every row (optional)"
                        value={text}
                        maxLength={2000}
                        onChange={(event) => updateColumn(id, { text: event.target.value })}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Button type="button" size="sm" variant="outline" disabled={draft.length >= MAX_EXCEL_COLUMNS} onClick={addColumn}><Plus className="size-3.5" /> Add column</Button>
          {!hasVisibleColumn && <p role="status" className="text-xs text-muted-foreground">Include at least one column.</p>}
        </div>

        <DialogFooter className="m-0 flex-row items-center justify-between rounded-none border-0 px-4 py-3 sm:justify-between sm:px-5">
          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(defaults)}>Reset to default</Button>
          <Button type="button" size="sm" disabled={!canApply} onClick={apply}>Apply columns</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
