import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import api from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import AccountPicker from "@/features/accounts/components/AccountPicker";
import { useContactFolders } from "../hooks/useContactFolders";

const fieldClass = "h-8 w-full min-w-0 border-0! bg-transparent px-0 text-xs outline-none! ring-0! shadow-none! placeholder:text-muted-foreground disabled:opacity-50";

export default function ContactFolderEditor({ onClose, onSaved, initialFolderId = "", folderOnly = false }) {
  const id = useId();
  const client = useQueryClient();
  const folders = useContactFolders(!folderOnly);
  const [folderId, setFolderId] = useState(initialFolderId || "new");
  const [account, setAccount] = useState(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const needsAccount = folderOnly || folderId === "new";
  const singleNumber = input.split(/[\n,;\t]+/).filter((number) => number.trim()).length === 1;
  const canSave = (!needsAccount || account) && (folderOnly || input.trim());

  const save = async (event) => {
    event.preventDefault();
    if (saving || !canSave) return;
    setSaving(true);
    setError("");
    try {
      const response = folderOnly
        ? await api.post("/groups", { sourceUserId: account.value })
        : await api.post("/contacts/save-to-folder", {
          phoneNumbers: input,
          ...(needsAccount ? { sourceUserId: account.value } : { groupId: folderId }),
          ...(singleNumber && { name: name.trim(), description: description.trim() }),
        });
      const data = response.data.data;
      toast.add({ title: folderOnly ? "Whitelist folder opened" : `${data.addedCount} ${data.addedCount === 1 ? "whitelist number" : "whitelist numbers"} saved`, description: !folderOnly && data.skippedCount ? `${data.skippedCount} already in this folder.` : undefined, type: "success" });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["contact-folders"] }),
        client.invalidateQueries({ queryKey: ["admin"] }),
        client.invalidateQueries({ queryKey: ["tracked-numbers"] }),
      ]);
      onSaved?.(folderOnly ? data : data.folder);
      onClose();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  return <form aria-label={folderOnly ? "Create whitelist folder" : "Save numbers to Whitelist Numbers"} onSubmit={save}
    onKeyDown={(event) => { if (event.key === "Escape" && event.currentTarget.contains(event.target)) { event.preventDefault(); event.stopPropagation(); if (!saving) onClose(); } }}
    className="max-w-md space-y-3 py-3">
    {!folderOnly && <div className="flex items-center gap-3">
      <label htmlFor={`${id}-folder`} className="shrink-0 text-xs text-muted-foreground">Save to</label>
      <select id={`${id}-folder`} value={folderId} disabled={saving} onChange={(event) => setFolderId(event.target.value)} className={fieldClass}>
        <option value="new">Choose a user or reseller…</option>
        {(folders.data || []).map((folder) => <option key={folder._id} value={folder._id}>{folder.sourceUserId?.username || folder.name}{folder.sourceUserId?.email ? ` (${folder.sourceUserId.email})` : ""}</option>)}
      </select>
    </div>}
    {needsAccount && <div className="space-y-1">
      <label htmlFor={`${id}-account`} className="text-xs font-medium">User or reseller account</label>
      <AccountPicker id={`${id}-account`} label="User or reseller account" selectedOption={account} disabled={saving}
        onChange={(_, option) => setAccount(option)} />
    </div>}
    {!folderOnly && folders.isError && <p role="alert" className="text-xs text-destructive">Could not load folders. <button type="button" className="underline" onClick={() => folders.refetch()}>Retry</button></p>}
    {!folderOnly && <div>
      <label htmlFor={`${id}-numbers`} className="sr-only">Phone numbers</label>
      <textarea id={`${id}-numbers`} autoFocus={!needsAccount} value={input} onChange={(event) => setInput(event.target.value)} required rows={3} disabled={saving}
        className="max-h-36 w-full resize-y border-0 border-b border-input bg-transparent py-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-foreground" placeholder="Paste numbers with country codes, one per line" />
    </div>}
    {!folderOnly && singleNumber && <div className="space-y-2">
      <div className="space-y-1">
        <label htmlFor={`${id}-name`} className="text-xs font-medium">Name (optional)</label>
        <Input id={`${id}-name`} value={name} onChange={(event) => setName(event.target.value)} maxLength={100} disabled={saving} />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-description`} className="text-xs font-medium">Number description (optional)</label>
        <Input id={`${id}-description`} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} disabled={saving} />
      </div>
    </div>}
    {error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
    <div className="flex items-center gap-1">
      <Button type="submit" size="xs" disabled={saving || !canSave}>
        {saving && <Loader2 className="size-3 animate-spin" />}{folderOnly ? "Create folder" : "Save"}
      </Button>
      <Button type="button" size="xs" variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button>
    </div>
  </form>;
}
