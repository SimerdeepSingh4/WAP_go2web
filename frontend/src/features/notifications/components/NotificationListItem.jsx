import { useRef, useState } from "react";
import { Link } from "react-router";
import { animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import { ArrowUpRight, Bell, Check, Globe, Info, Loader2, MailOpen, Megaphone, MessageCircle, Undo2, UserRound, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { getNotificationSubject, getSubdomainRequestNotification } from "../lib/notification.utils.js";

const categories = {
  campaigns: { icon: Megaphone, label: "Campaigns", tone: "text-blue-600 dark:text-blue-400" },
  credits: { icon: Wallet, label: "Credits", tone: "text-emerald-600 dark:text-emerald-400" },
  accounts: { icon: UserRound, label: "Accounts", tone: "text-violet-600 dark:text-violet-400" },
  system: { icon: Info, label: "System", tone: "text-amber-600 dark:text-amber-400" },
};
const subdomainCategory = { icon: Globe, label: "White-label request", tone: "text-violet-700 dark:text-violet-300" };
const tint = "color-mix(in oklab, currentColor 12%, transparent)";
const reel = Array.from({ length: 20 }, (_, index) => index % 10);

function NotificationBody({ text }) {
  return text.split(/((?:Super Admin|Reseller|User)\s+"[^"]+")/g).map((part, index) => {
    const account = part.match(/^(Super Admin|Reseller|User)\s+"([^"]+)"$/);
    return account ? <span key={index}>{account[1]} <strong className="font-semibold text-foreground">{account[2]}</strong></span> : part;
  });
}

function relativeTime(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function CreditAmount({ amount, reduced }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" aria-label={`${amount} credits`}>
      <span aria-hidden="true" className="flex text-xl font-semibold leading-none tracking-tight text-foreground tabular-nums">
        {[...amount].map((char, index) => /\d/.test(char) ? (
          <span key={index} className="relative inline-block h-[1.15em] overflow-hidden leading-[1.15]">
            <span className="invisible">0</span>
            <motion.span className="absolute inset-x-0 top-0 flex flex-col" initial={reduced ? false : { y: 0 }} animate={{ y: `-${(10 + Number(char)) * 1.15}em` }} transition={{ duration: reduced ? 0 : 0.85 + index * 0.06, delay: reduced ? 0 : 0.2, ease: [0.15, 0.85, 0.25, 1] }}>
              {reel.map((digit, key) => <span key={key}>{digit}</span>)}
            </motion.span>
          </span>
        ) : <span key={index}>{char}</span>)}
      </span>
      <span className="text-[11px] text-muted-foreground">credits</span>
    </div>
  );
}

export default function NotificationListItem({ item, base, action, isPreview, onArchive, onOpen, compact = false, day }) {
  const { user } = useAuth();
  const reduced = useReducedMotion();
  const dragged = useRef(false);
  const card = useRef(null);
  const [dismissing, setDismissing] = useState(false);
  const x = useMotionValue(0);
  const creditRequest = item.itemType === "transaction" && item.fieldKey === "REQUEST";
  const subdomainRequest = user?.role === "Super Admin" ? getSubdomainRequestNotification(item) : null;
  const important = item.priority === "urgent" && !subdomainRequest;
  const supportRequest = item.itemType === "support";
  const category = subdomainRequest ? subdomainCategory : supportRequest ? { icon: MessageCircle, label: "Support", tone: "text-red-600 dark:text-red-400" } : creditRequest ? { icon: Wallet, label: "Credit request", tone: "text-amber-700 dark:text-amber-400" } : categories[item.category] || { icon: Bell, label: "Update", tone: "text-primary" };
  const Icon = category.icon;
  const unread = !item.readAt && !item.archivedAt;
  const subject = !subdomainRequest && getNotificationSubject(item);
  const showSubject = subject && (user?.role === "Super Admin" || user?.role === "Reseller");
  // Animate details present in the notification without inventing delivery progress.
  const amount = item.category === "credits" ? item.body?.match(/\b([\d,]+(?:\.\d+)?)\s+credits\b/i)?.[1] : null;
  const status = item.category === "campaigns" ? item.title?.match(/^Campaign (ongoing|completed|pending|paused|scheduled|stopped|failed|sent)\b/i)?.[1] : null;
  const disabled = dismissing || action.isPendingFor(item._id) || isPreview;
  const canSwipe = !disabled && !item.archivedAt;
  const readPending = action.isReadPendingFor(item._id);
  const href = subdomainRequest?.href || (item.href?.startsWith(base + "/") ? item.href : base + "/notifications");
  const title = subdomainRequest?.host || item.title;
  const open = () => { if (!item.readAt && !disabled) action.mutate({ id: item._id, read: true }); onOpen?.(); };
  const slideTo = (target) => animate(x, target, { type: "tween", ease: "easeOut", duration: reduced ? 0 : 0.2 });
  const archive = async () => {
    if (disabled) return;
    try {
      await action.mutateAsync({ id: item._id, archived: !item.archivedAt });
    } catch {
      if (card.current) {
        setDismissing(false);
        slideTo(0);
      }
      return;
    }
    onArchive?.();
  };
  const finishSwipe = (event, { offset }) => {
    const distance = Math.abs(offset.x);
    if (!canSwipe || event.type !== "pointerup" || distance < 72 || distance <= Math.abs(offset.y) * 1.5) {
      slideTo(0);
      return;
    }
    if (!card.current) return;
    slideTo(Math.sign(offset.x) * Math.max(card.current.offsetWidth, Math.abs(x.get())));
    setDismissing(true);
    void archive();
  };
  const collapsed = { opacity: 0, height: 0 };

  return (
    <motion.li layout={reduced ? false : "position"} inert={dismissing} initial={reduced ? false : { opacity: 0, height: 0, y: -16, scale: 0.96 }} animate={dismissing ? collapsed : { opacity: 1, height: "auto", y: 0, scale: 1 }} exit={dismissing ? collapsed : { ...collapsed, x: reduced ? 0 : 64, scale: reduced ? 1 : 0.98 }} transition={reduced ? { duration: 0 } : { duration: dismissing ? 0.2 : 0.34, opacity: { duration: 0.2 }, y: { type: "spring", stiffness: 340, damping: 25 } }} className="relative min-w-0 overflow-hidden" data-notification={item._id}>
      {day && <p className="px-2 pb-2 pt-3 text-[10px] font-medium text-muted-foreground">{day}</p>}
      <div className="mb-1.5">
        <motion.article
          ref={card}
          style={{ x, touchAction: canSwipe ? "pan-y pinch-zoom" : undefined }}
          drag={canSwipe ? "x" : false}
          dragMomentum={false}
          onPointerDownCapture={() => { dragged.current = false; }}
          onDragStart={() => { dragged.current = true; }}
          onDragEnd={finishSwipe}
          onClickCapture={event => {
            if (dragged.current && event.detail !== 0) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          aria-label={`${important ? "Important, " : ""}${category.label}: ${title}`}
          className={`group relative rounded-xl border ${subdomainRequest ? "border-violet-200/80 border-l-4 bg-violet-50/70 dark:border-violet-800 dark:bg-violet-950/30" : important ? "border-red-300 border-l-4 bg-red-50/70 dark:border-red-800 dark:bg-red-950/25" : creditRequest ? "border-amber-300 border-l-4 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-950/25" : "border-border/80 bg-card hover:border-border"} text-foreground shadow-sm transition-colors ${compact ? "px-2.5 py-2" : "px-3 py-2.5 sm:px-4"}`}>
          <div className="flex items-start gap-2">
            <span className={`relative grid size-7 shrink-0 place-items-center rounded-lg ${category.tone}`} style={{ background: tint }}>
              <Icon className="size-4" aria-hidden="true" />
              {unread && !reduced && <motion.span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-xl border-2 border-current" initial={{ scale: 1, opacity: 0.5 }} animate={{ scale: 1.8, opacity: 0 }} transition={{ duration: 0.9, delay: 0.26 }} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 pr-5 text-[11px] text-muted-foreground">
                {important && <span className="rounded-full border border-red-200 bg-red-100 px-2 py-0.5 font-semibold text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">Important</span>}
                <span className={creditRequest ? "rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 font-semibold text-foreground dark:border-amber-700 dark:bg-amber-900" : "font-medium"}>{category.label}</span><span aria-hidden="true">&middot;</span>
                <time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString()} className="tabular-nums">{relativeTime(item.createdAt)}</time>
              </div>
              <Link draggable={false} to={href} onClick={open} onKeyDown={(event) => { if (event.key === "Delete") { event.preventDefault(); archive(); } }} className="mt-0.5 block rounded-sm outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                <p className={`text-sm font-semibold leading-snug text-foreground ${subdomainRequest?.host ? "wrap-anywhere pr-4 font-mono" : "break-words pr-3"}`}>{title}</p>
              </Link>
              {subdomainRequest?.host && subdomainRequest.requester ? (
                <p className="mt-0.5 wrap-anywhere text-xs leading-snug text-muted-foreground">Requested by <strong className="font-medium text-foreground">{subdomainRequest.requester}</strong></p>
              ) : item.body && <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-snug text-muted-foreground"><NotificationBody text={item.body} /></p>}
              {amount && <CreditAmount amount={amount} reduced={reduced} />}
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {(showSubject || status) && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
              {showSubject && <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground"><UserRound className="size-3 shrink-0" /><span className="truncate">{subject.username}{subject.role ? ` (${subject.role})` : ""}</span></span>}
              {status && <motion.span initial={reduced ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : 0.26 }} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium capitalize text-foreground`} style={{ background: tint }}>{["completed", "sent"].includes(status.toLowerCase()) ? <Check className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />}{status}</motion.span>}
            </div>}
            <div className="relative z-10 ml-auto flex shrink-0 items-center gap-1">
            <Button type="button" variant={item.readAt ? "outline" : "default"} size="xs" disabled={disabled} aria-busy={readPending} onClick={() => action.mutate({ id: item._id, read: !item.readAt })} className="rounded-full px-2 text-[11px]">{readPending ? <Loader2 className="animate-spin" /> : item.readAt ? <MailOpen /> : <Check />}{item.readAt ? "Mark unread" : "Mark read"}</Button>
            <Link draggable={false} to={href} onClick={open} className={`inline-flex items-center gap-1 rounded-full border text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${subdomainRequest ? "h-7 border-violet-300 bg-violet-100 px-2.5 text-violet-900 hover:bg-violet-200 dark:border-violet-700 dark:bg-violet-900/50 dark:text-violet-200 dark:hover:bg-violet-900" : "h-6 border-border bg-background px-2 hover:bg-muted"}`}>{subdomainRequest ? "Review request" : "View"}<ArrowUpRight className="size-3" aria-hidden="true" /></Link>
            </div>
          </div>
          {unread && <span aria-label="Unread" className={`pointer-events-none absolute right-10 top-4 size-2 rounded-full transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 sm:right-4 ${category.tone}`} style={{ background: "currentColor" }} />}
          <Button type="button" variant="ghost" size="icon-xs" aria-label={item.archivedAt ? "Restore notification" : "Archive notification"} title={item.archivedAt ? "Restore notification" : "Archive notification"} disabled={disabled} onClick={archive} className="absolute right-2 top-2 z-10 rounded-full text-muted-foreground opacity-100 transition-opacity hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">{item.archivedAt ? <Undo2 /> : <X />}</Button>
        </motion.article>
      </div>
    </motion.li>
  );
}
