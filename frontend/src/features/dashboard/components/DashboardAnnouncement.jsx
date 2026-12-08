import { Megaphone } from "lucide-react";
import { usePlatformSettings } from "@/features/admin/hooks/usePlatformSettings";
import "./dashboard-announcement.css";

const styles = {
  dashboardAnnouncement: {
    banner: "border-amber-500 from-amber-300 via-yellow-200 to-amber-300 text-amber-950 dark:from-amber-950 dark:via-amber-900 dark:to-amber-950 dark:text-amber-100",
    icon: "bg-amber-950 text-amber-100 dark:bg-amber-300 dark:text-amber-950",
    label: "Dashboard announcement",
  },
  campaignAnnouncement: {
    banner: "border-sky-500 from-sky-300 via-blue-100 to-sky-300 text-sky-950 dark:from-sky-950 dark:via-blue-900 dark:to-sky-950 dark:text-sky-100",
    icon: "bg-sky-950 text-sky-100 dark:bg-sky-300 dark:text-sky-950",
    label: "Campaigns announcement",
  },
  filteringAnnouncement: {
    banner: "border-violet-500 from-violet-300 via-purple-100 to-violet-300 text-violet-950 dark:from-violet-950 dark:via-purple-900 dark:to-violet-950 dark:text-violet-100",
    icon: "bg-violet-950 text-violet-100 dark:bg-violet-300 dark:text-violet-950",
    label: "Number Filtering announcement",
  },
};

export default function DashboardAnnouncement({ field }) {
  const settings = usePlatformSettings();
  const message = settings.data?.settings?.[field];
  if (!message) return null;
  const style = styles[field];

  return (
    <aside aria-label={style.label} className={`dashboard-announcement border-b-2 bg-linear-to-r ${style.banner}`}>
      <span className={`grid size-8 place-items-center rounded-md ${style.icon}`}>
        <Megaphone aria-hidden="true" className="size-4" />
      </span>
      <div className="dashboard-announcement-viewport">
        <div className="dashboard-announcement-scroll">
          <p>{message}</p>
          <p aria-hidden="true">{message}</p>
        </div>
      </div>
    </aside>
  );
}
