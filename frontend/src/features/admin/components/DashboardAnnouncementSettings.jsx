  import { useState } from "react";
  import { Button } from "@/components/ui/button";
  import { Label } from "@/components/ui/label";
  import { Textarea } from "@/components/ui/textarea";
  import { toast } from "@/components/ui/toast";
  import { usePlatformSettings, useUpdatePlatformSettings } from "../hooks/usePlatformSettings";

  const announcements = [
    ["dashboardAnnouncement", "Dashboard announcement"],
    ["campaignAnnouncement", "Campaigns announcement"],
    ["filteringAnnouncement", "Number Filtering announcement"],
  ];

  export default function DashboardAnnouncementSettings() {
    const settings = usePlatformSettings();
    const saved = settings.data?.settings;
    const [draft, setDraft] = useState({});
    const changes = Object.fromEntries(Object.entries(draft)
      .map(([field, message]) => [field, message.trim()])
      .filter(([field, message]) => message !== (saved?.[field] ?? "")));
    const canSave = settings.isSuccess && !settings.isError && Object.keys(changes).length > 0;
    const update = useUpdatePlatformSettings({
      verifySaved: (data, submitted) => {
        if (!data?.success || Object.entries(submitted).some(([field, message]) => data.settings?.[field] !== message)) {
          throw new Error("The server did not confirm the saved announcements. Your draft is still here. Check that the announcement backend files are deployed and restart the app.");
        }
      },
      onSuccess: () => {
        setDraft({});
        toast.add({ title: "Announcement updated", type: "success" });
      },
      onError: (error) => toast.add({ title: "Could not save announcement", description: error.response?.data?.message || error.message, type: "error" }),
    });

    return (
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !update.isPending) update.mutate(changes);
      }}>
        <p id="dashboard-announcement-help" className="text-sm text-muted-foreground">Shown to Resellers and Users. Clear a message and save to hide its banner.</p>
        {announcements.map(([field, label]) => (
          <div key={field} className="space-y-2">
            <Label htmlFor={field}>{label}</Label>
            <Textarea id={field} aria-describedby="dashboard-announcement-help" rows={2} maxLength={240} value={draft[field] ?? saved?.[field] ?? ""} onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} disabled={!settings.isSuccess || update.isPending} />
          </div>
        ))}
        {settings.isError && <p role="alert">Could not load the announcement. <Button type="button" variant="outline" onClick={() => settings.refetch()}>Retry</Button></p>}
        <Button type="submit" disabled={!canSave || update.isPending}>{update.isPending ? "Saving…" : "Save announcements"}</Button>
      </form>
    );
  }
