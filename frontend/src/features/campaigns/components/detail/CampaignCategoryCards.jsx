import { useState, useMemo, useEffect, useRef } from "react";
import {
  Users,
  Bookmark,
  GripVertical,
  CheckCircle2,
  Copy,
  Check,
  Plus,
  Trash2,
  FileSpreadsheet,
  Play,
  Loader2,
  RotateCcw,
  Wallet,
  ListChecks,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import api from "@/api/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { initialCampaignReportRows, originalCampaignEntries } from "../../../../../../shared/campaignContacts.js";
import { BASE_COLUMNS, DEFAULT_REPORT_CATEGORY_LABELS, DEFAULT_REPORT_CATEGORY_TITLES, MAX_REPORT_REASON_LENGTH, NO_REPORT_REASON, REPORT_DELIVERY_STATUSES, formatReportDeliveryStatus, normalizeCampaignReportDuplicates, normalizeDuplicateRows, reportCategoryRole, reportCategoryRoles, shouldMaskReportNumbers } from "@campaign-sheet";
import { number, published } from "@/lib/format";
import OverviewMetricCards from "@/features/dashboard/components/OverviewMetricCards";
import { useAuth } from "@/features/auth/hooks/useAuth";  
import { readCampaignDraft, removeCampaignDraft, writeCampaignDraft } from "../../lib/draftStorage";
import { buildReportCategoryEntries, countReportNumbers, findUnassignedReportRows, moveReportCategoryNumbers, validateReportCategoryNumbers } from "../../lib/reportCategoryNumbers";
import { reportCreditPlan } from "../../lib/reportPreview";
import { downloadReportWorkbook } from "../../lib/downloadReportWorkbook";
import OriginalUploadPreview from "../report/OriginalUploadPreview";
import ExcelColumnsDialog from "../report/ExcelColumnsDialog";
import ReportCategoryCard, { ReportCategoryNumbers } from "../report/ReportCategoryCard";

const digits = (v) => String(v ?? "").replace(/\D/g, "") || String(v ?? "").trim();

function creditCaption(breakdown) {
  if (!breakdown) return "Credits";
  return `${number(breakdown.base)} base + ${number(breakdown.button)} button credits`;
}

const DELIVERY_STATUS_DETAILS = {
  delivered: { description: "The message reached the recipient.", color: "border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300" },
  sent: { description: "The message was sent. Delivery has yet to be confirmed.", color: "border-sky-200 text-sky-700 dark:border-sky-800 dark:text-sky-300" },
  congestion: { description: "The network was busy.", color: "border-amber-200 text-amber-700 dark:border-amber-800 dark:text-amber-300" },
  failed: { description: "The message could not be sent or delivered.", color: "border-rose-200 text-rose-700 dark:border-rose-800 dark:text-rose-300" },
};
const CATEGORY_DELIVERY_OPTIONS = REPORT_DELIVERY_STATUSES.map((value) => ({
  value, label: formatReportDeliveryStatus(value), description: DELIVERY_STATUS_DETAILS[value].description,
}));
const DELIVERY_STATUS_OPTIONS = CATEGORY_DELIVERY_OPTIONS.map(({ value, label }) => ({
  value, label: `Status: ${label}`,
}));
const CREDIT_STATUS_OPTIONS = [
  { value: "keep", label: "Charged", description: "Keep the charge for these numbers." },
  { value: "refund", label: "Refunded", description: "Return credits for these numbers when the report is published." },
];

function CategoryChoices({ name, title, options, value, onChange }) {
  const descriptionId = `${name}-description`;
  return (
    <fieldset className="min-w-0" aria-describedby={descriptionId}>
      <legend className="mb-2 text-xs font-semibold text-foreground">{title}</legend>
      <div className="grid grid-cols-2 gap-2">
        {options.map((option) => (
          <label key={option.value} className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-2 text-xs font-medium transition-colors hover:border-primary/40 has-checked:border-primary/60 has-checked:bg-primary/5">
            <input type="radio" name={name} value={option.value} checked={value === option.value}
              onChange={() => onChange(option.value)} className="size-3.5 shrink-0 accent-primary" />
            <span className="wrap-anywhere">{option.label}</span>
          </label>
        ))}
      </div>
      <p id={descriptionId} className="mt-1.5 text-xs leading-4 text-muted-foreground">
        {options.find((option) => option.value === value)?.description}
      </p>
    </fieldset>
  );
}

const DEFAULT_FAILURE_NOTES = {
  wrong: "The phone number is incorrect.",
  non_whatsapp: "This number is not on WhatsApp.",
  duplicate: "This number was on the list more than once.",
};
const NOTE_PRESETS = {
  failed: [...Object.values(DEFAULT_FAILURE_NOTES), "This number blocked messages from us.", "The messaging service could not send this message."],
  sent: ["The message was sent. We don't know if it arrived yet.", "The message was sent. We did not get a delivery update."],
  congestion: ["The network was busy.", "Too many messages were sent at once.", "The message is waiting to be sent."],
};

function CategoryNoteField({ card, status, value, onChange, hasNumbers, disabled }) {
  const presets = NOTE_PRESETS[status];
  if (!presets) return null;

  const id = `note-${card.key}`;
  const needsNote = status === "failed" && hasNumbers && (!value.trim() || value.trim() === NO_REPORT_REASON);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-foreground">Note for campaign creator<span className="sr-only"> for {card.title}</span></label>
      <div className="flex min-w-0 items-stretch overflow-hidden rounded-lg border border-input bg-card focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
        <Input id={id} className="h-auto min-h-9! flex-1 rounded-none border-0 bg-transparent! px-3 text-base! focus-visible:ring-0 sm:text-sm!"
          value={value} onChange={(event) => onChange(event.target.value)} maxLength={MAX_REPORT_REASON_LENGTH}
          placeholder="Write what happened" disabled={disabled}
          aria-describedby={needsNote ? `${id}-warning` : undefined} />
        <Select value={presets.includes(value) ? value : null} onValueChange={(preset) => preset && onChange(preset)} disabled={disabled}>
          <SelectTrigger
            size="sm"
            aria-label={`Choose a preset for ${card.title}`}
            className={"h-auto! min-h-9! shrink-0 gap-1 rounded-none! border-0 border-l border-border! bg-muted/40! px-2.5 text-xs! font-medium text-muted-foreground shadow-none " +
              "hover:bg-muted! hover:text-foreground focus-visible:bg-muted! focus-visible:text-foreground focus-visible:ring-0 aria-expanded:bg-muted! aria-expanded:text-foreground"}
          >
            <span>Presets</span>
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            {presets.map((preset) => <SelectItem key={preset} value={preset} className="text-xs">{preset}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {needsNote && <p id={`${id}-warning`} className="text-xs text-amber-700 dark:text-amber-300">Add a short note so the campaign creator knows why these numbers failed. You can still save the report.</p>}
    </div>
  );
}

const MAX_CATEGORY_NAME_LENGTH = 80;

const DEFAULT_CARDS = [
  {
    key: "delivered",
    label: DEFAULT_REPORT_CATEGORY_LABELS.delivered,
    title: DEFAULT_REPORT_CATEGORY_TITLES.delivered,
    description: "Successfully delivered messages to recipient",
    defaultBilling: "keep",
    defaultStatus: "delivered",
  },
  {
    key: "duplicate",
    label: DEFAULT_REPORT_CATEGORY_LABELS.duplicate,
    title: DEFAULT_REPORT_CATEGORY_TITLES.duplicate,
    description: "Duplicate numbers detected in submission",
    defaultBilling: "refund",
    defaultStatus: "failed",
  },
  {
    key: "wrong",
    label: DEFAULT_REPORT_CATEGORY_LABELS.wrong,
    title: DEFAULT_REPORT_CATEGORY_TITLES.wrong,
    description: "Invalid format, wrong country code or wrong number",
    defaultBilling: "refund",
    defaultStatus: "failed",
  },
  {
    key: "non_whatsapp",
    label: DEFAULT_REPORT_CATEGORY_LABELS.non_whatsapp,
    title: DEFAULT_REPORT_CATEGORY_TITLES.non_whatsapp,
    description: "Numbers not registered on WhatsApp",
    defaultBilling: "refund",
    defaultStatus: "failed",
  },
];

function categoryNameError(value, cards, currentKey) {
  const name = value.trim();
  if (!name) return "Enter a category name.";
  if (name.length > MAX_CATEGORY_NAME_LENGTH) return `Use ${MAX_CATEGORY_NAME_LENGTH} characters or fewer.`;
  const normalized = name.toLowerCase();
  const role = reportCategoryRole(name);
  if (cards.some(({ key, label, title }) => key !== currentKey && (
    label.trim().toLowerCase() === normalized || title.trim().toLowerCase() === normalized ||
    (role && role === reportCategoryRole(label))
  ))) return "A category with this name already exists.";
  return "";
}

export default function CampaignCategoryCards({ campaign }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const adminId = user?.id || user?._id;
  const savedCategoriesKey = ["saved-recipient-categories", adminId];
  const savedCategories = useQuery({
    queryKey: savedCategoriesKey,
    enabled: Boolean(adminId),
    queryFn: async () => (await api.get("/settings/recipient-categories")).data.categories,
  });
  const bookmark = useMutation({
    mutationFn: async ({ category, removeId }) => {
      if (removeId) await api.delete(`/settings/recipient-categories/${removeId}`);
      else await api.put("/settings/recipient-categories", category);
    },
    onSuccess: async (_, { removeId }) => {
      await queryClient.invalidateQueries({ queryKey: savedCategoriesKey });
      toast.add({ title: removeId ? "Bookmark removed" : "Category saved for future campaigns", type: "success" });
    },
    onError: (error) => toast.add({ title: error.response?.data?.message || "Could not update the bookmark. Try again.", type: "error" }),
  });
  const draftKey = `admin-report-cards:${adminId}:${campaign._id}`;
  const [draftReady, setDraftReady] = useState(false);
  const draftSaveTimer = useRef(null);
  const draftStorageQueue = useRef(Promise.resolve());

  const isCategorized = Boolean(campaign.campaignCreditCharge || campaign.category === "CAMPAIGN");
  const savedRoles = useMemo(() => reportCategoryRoles(campaign.customRecipientTabs, campaign.recipientCategoryLabels),
    [campaign.customRecipientTabs, campaign.recipientCategoryLabels]);

  /* ---------------- 1. Extract Original Upload Sequence ---------------- */
  // Preserves the EXACT sequence in which the user uploaded their phone numbers
  const originalUploadedNumbers = useMemo(() => {
    const rows = campaign.recipientEntries?.length ? campaign.recipientEntries : initialCampaignReportRows(campaign);
    const sorted = [...rows].sort((a, b) => Number(a.rowNumber) - Number(b.rowNumber));
    return normalizeCampaignReportDuplicates(sorted, campaign).map((entry) => ({
      ...entry,
      rowNumber: Number(entry.rowNumber),
      phoneNumber: digits(entry.phoneNumber),
      initialTab: entry.tabKey || (entry.status === "failed" ? savedRoles.wrong?.key : savedRoles.delivered?.key) || "all",
      legacyDuplicate: Boolean(savedRoles.duplicate && entry.tabKey === savedRoles.duplicate.key && !entry.isDuplicate),
    }));
  }, [campaign, savedRoles]);
  const originalReportRowCount = useMemo(() => (
    campaign.originalReportRowCount ?? originalCampaignEntries(campaign).length
  ), [campaign]);
  const refundableNumbers = useMemo(() => {
    if (!isCategorized && campaign.userId?.role === "Super Admin") return undefined;
    const refundableNumbers = new Set();
    for (const { rowNumber, phoneNumber } of originalUploadedNumbers) {
      if (rowNumber <= originalReportRowCount) refundableNumbers.add(phoneNumber);
    }
    return refundableNumbers;
  }, [campaign.userId?.role, isCategorized, originalReportRowCount, originalUploadedNumbers]);

  /* ---------------- 2. Custom Categories State ---------------- */
  const [customCards, setCustomCards] = useState(
    campaign.customRecipientTabs || []
  );

  const [cardLabels, setCardLabels] = useState(campaign.recipientCategoryLabels || {});
  const [cardOrder, setCardOrder] = useState(campaign.recipientCategoryOrder || []);
  const [dropTarget, setDropTarget] = useState(null);
  // Keep explicit reasons from saved reports and older browser drafts.
  const [cardReasons, setCardReasons] = useState(campaign.recipientCategoryReasons);
  const [maskNumbers, setMaskNumbers] = useState(() => shouldMaskReportNumbers(campaign));
  const [excelColumns, setExcelColumns] = useState(campaign.excelColumns ?? null);
  const [savedRevision, setSavedRevision] = useState(campaign.spreadsheetRevision || 0);
  const [renameCard, setRenameCard] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const allCards = useMemo(() => {
    return [...DEFAULT_CARDS, ...customCards].map((card) => ({
      ...card,
      label: cardLabels[card.key] || card.label,
      title: cardLabels[card.key] || card.title || card.label,
      description: cardLabels[card.key] && reportCategoryRole(cardLabels[card.key]) !== reportCategoryRole(card.label) ? undefined : card.description,
      defaultStatus: card.defaultStatus || card.deliveryStatus || ((card.defaultBilling || card.billingAction) === "refund" ? "failed" : "delivered"),
    }));
  }, [customCards, cardLabels]);
  const orderedCards = useMemo(() => {
    const rank = new Map(cardOrder.map((key, index) => [key, index]));
    return [...allCards].sort((a, b) => (rank.get(a.key) ?? rank.size) - (rank.get(b.key) ?? rank.size));
  }, [allCards, cardOrder]);
  function moveCard(key, targetKey) {
    const keys = orderedCards.map(card => card.key);
    const from = keys.indexOf(key), to = keys.indexOf(targetKey);
    if (from < 0 || to < 0 || from === to) return;
    keys.splice(from, 1);
    keys.splice(to, 0, key);
    setCardOrder(keys);
  }
  function pointerTarget(event) {
    return document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-category-key]")?.dataset.categoryKey;
  }
  const roles = useMemo(() => reportCategoryRoles(customCards, cardLabels), [customCards, cardLabels]);
  const duplicateKey = roles.duplicate?.key ?? null;
  const deliveredKey = roles.delivered?.key ?? null;
  const { knownNumbers, primarySlots, duplicateSlots } = useMemo(() => {
    const knownNumbers = new Set();
    const primarySlots = new Map();
    const duplicateSlots = new Map();
    for (const { phoneNumber, initialTab, isDuplicate, legacyDuplicate } of originalUploadedNumbers) {
      knownNumbers.add(phoneNumber);
      const repeats = duplicateKey && (isDuplicate || (legacyDuplicate && initialTab === duplicateKey));
      const slots = repeats ? duplicateSlots : primarySlots;
      slots.set(phoneNumber, (slots.get(phoneNumber) ?? 0) + 1);
    }
    return { knownNumbers, primarySlots, duplicateSlots };
  }, [originalUploadedNumbers, duplicateKey]);
  const renameError = categoryNameError(renameValue, allCards, renameCard);
  const handleRenameCard = () => {
    if (!renameCard || renameError) return;
    const label = renameValue.trim();
    setCardLabels((previous) => ({ ...previous, [renameCard]: label }));
    setRenameCard(null);
  };

  /* ---------------- 3. Card Billing & Delivery Status State ---------------- */
  const [cardBillings, setCardBillings] = useState(() => {
    const billings = {
      delivered: "keep",
      duplicate: "refund",
      wrong: "refund",
      non_whatsapp: "refund",
    };
    for (const c of campaign.customRecipientTabs || []) {
      billings[c.key] = c.defaultBilling || c.billingAction || "refund";
    }
    for (const entry of campaign.recipientEntries || []) {
      if (entry.tabKey in billings && entry.billingAction) {
        billings[entry.tabKey] = entry.billingAction === "refund" ? "refund" : "keep";
      }
    }
    return billings;
  });

  const [cardStatuses, setCardStatuses] = useState(() => {
    const statuses = {
      delivered: "delivered",
      duplicate: "failed",
      wrong: "failed",
      non_whatsapp: "failed",
    };
    for (const c of campaign.customRecipientTabs || []) {
      const billing = c.defaultBilling || c.billingAction || "refund";
      statuses[c.key] = c.deliveryStatus || c.defaultStatus || (billing === "refund" ? "failed" : "delivered");
    }
    for (const entry of campaign.recipientEntries || []) {
      if (entry.tabKey in statuses && REPORT_DELIVERY_STATUSES.includes(entry.status)) {
        statuses[entry.tabKey] = entry.status;
      }
    }
    return statuses;
  });

  /* ---------------- 4. Direct Textarea Text State per Card ---------------- */
  // Each card maintains its plain multiline string: "919876543210\n919876543211..."
  const [cardTexts, setCardTexts] = useState(() => {
    const buckets = {
      delivered: [],
      duplicate: [],
      wrong: [],
      non_whatsapp: [],
    };
    for (const c of campaign.customRecipientTabs || []) {
      buckets[c.key] = [];
    }

    for (const item of originalUploadedNumbers) {
      const originalKey = campaign.spreadsheetRevision ? item.initialTab : savedRoles[item.initialTab]?.key ?? item.initialTab;
      const target = Object.hasOwn(buckets, originalKey) ? originalKey : savedRoles.delivered?.key;
      if (target) buckets[target].push(item.phoneNumber);
    }

    const texts = {};
    for (const [key, nums] of Object.entries(buckets)) {
      texts[key] = nums.join("\n");
    }
    return texts;
  });

  const currentSnapshot = useMemo(
    () => JSON.stringify({ customCards, cardOrder, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns }),
    [customCards, cardOrder, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns]
  );
  const [serverSnapshot, setServerSnapshot] = useState(currentSnapshot);
  const importedBookmarks = useRef(false);
  const hasLocalEdits = currentSnapshot !== serverSnapshot;
  const [missingRows, setMissingRows] = useState([]);
  const [pendingReportAction, setPendingReportAction] = useState(null);
  const goBackRef = useRef(null);

  const handleReset = () => {
    const saved = JSON.parse(serverSnapshot);
    window.clearTimeout(draftSaveTimer.current);
    setCustomCards(saved.customCards);
    setCardOrder(saved.cardOrder || []);
    setCardLabels(saved.cardLabels);
    setCardReasons(saved.cardReasons);
    setCardBillings(saved.cardBillings);
    setCardStatuses(saved.cardStatuses);
    setCardTexts(saved.cardTexts);
    setMaskNumbers(saved.maskNumbers);
    setExcelColumns(saved.excelColumns);
    toast.add({ title: "Report changes reset", type: "info" });
  };

  useEffect(() => {
    let active = true;
    readCampaignDraft(draftKey).then((draft) => {
      if (!active) return;
      if (draft) {
        setCustomCards(draft.customCards || campaign.customRecipientTabs || []);
        setCardLabels(draft.cardLabels || campaign.recipientCategoryLabels || {});
        if (Array.isArray(draft.cardOrder)) setCardOrder(draft.cardOrder);
        if (draft.cardReasons) setCardReasons(draft.cardReasons);
        setCardBillings(draft.cardBillings || {});
        if (draft.cardStatuses) setCardStatuses((prev) => ({ ...prev, ...draft.cardStatuses }));
        setCardTexts(draft.cardTexts || {});
        if (typeof draft.maskNumbers === "boolean") setMaskNumbers(draft.maskNumbers);
        if (Object.hasOwn(draft, "excelColumns")) setExcelColumns(draft.excelColumns);
        toast.add({ title: "Unfinished report edits restored", type: "info" });
      }
      setDraftReady(true);
    }).catch(() => {
      if (active) setDraftReady(true);
    });
    return () => { active = false; };
  }, [draftKey, campaign.customRecipientTabs, campaign.recipientCategoryLabels]);

  useEffect(() => {
    if (!draftReady || !savedCategories.isSuccess || importedBookmarks.current) return;
    importedBookmarks.current = true;
    const existing = [...allCards];
    const additions = [];
    for (const category of savedCategories.data || []) {
      if (categoryNameError(category.name, existing)) continue;
      const key = `custom_${Date.now()}_${additions.length}`;
      const card = {
        key,
        label: category.name,
        description: `Custom category with ${formatReportDeliveryStatus(category.status)} status and ${category.billing === "refund" ? "Refund" : "Keep Charged"} rule`,
        defaultBilling: category.billing,
        deliveryStatus: category.status,
      };
      additions.push({ card, category });
      existing.push({ ...card, title: card.label });
    }
    if (!additions.length) return;
    // Merge the asynchronously loaded account templates after the campaign draft is restored.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCustomCards(previous => [...previous, ...additions.map(({ card }) => card)]);
    setCardBillings(previous => ({ ...previous, ...Object.fromEntries(additions.map(({ card, category }) => [card.key, category.billing])) }));
    setCardStatuses(previous => ({ ...previous, ...Object.fromEntries(additions.map(({ card, category }) => [card.key, category.status])) }));
    setCardReasons(previous => ({ ...previous, ...Object.fromEntries(additions.map(({ card, category }) => [card.key, { ...category.reasons }])) }));
  }, [draftReady, savedCategories.isSuccess, savedCategories.data, allCards]);

  useEffect(() => {
    if (!draftReady) return undefined;
    window.clearTimeout(draftSaveTimer.current);
    if (!hasLocalEdits) {
      draftStorageQueue.current = draftStorageQueue.current.then(() => removeCampaignDraft(draftKey)).catch(() => {});
      return undefined;
    }
    draftSaveTimer.current = window.setTimeout(() => {
      draftStorageQueue.current = draftStorageQueue.current.then(() => (
        writeCampaignDraft(draftKey, { customCards, cardOrder, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns })
      )).catch(() => {});
    }, 250);
    return () => window.clearTimeout(draftSaveTimer.current);
  }, [draftReady, draftKey, hasLocalEdits, customCards, cardOrder, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns]);

  // Read-only all contacts text
  const allContactsText = useMemo(() => {
    return originalUploadedNumbers.map((item) => item.phoneNumber).join("\n");
  }, [originalUploadedNumbers]);

  /* ---------------- 5. Parse Number Counts per Card ---------------- */
  const duplicateCard = allCards.find(({ key }) => key === duplicateKey);
  const duplicateValidation = useMemo(() => validateReportCategoryNumbers(cardTexts[duplicateKey] || "", {
    knownNumbers,
    duplicateSlots,
    refundableNumbers: (cardBillings[duplicateKey] || duplicateCard?.defaultBilling) === "refund" ? refundableNumbers : undefined,
  }), [cardTexts, duplicateKey, knownNumbers, duplicateSlots, cardBillings, duplicateCard, refundableNumbers]);
  const slotsOutsideDuplicates = useMemo(() => {
    const keptDuplicates = countReportNumbers(duplicateValidation.phoneNumbers);
    const slots = new Map(primarySlots);
    for (const [phone, count] of duplicateSlots) {
      const otherRows = (primarySlots.get(phone) ?? 0) + count - (keptDuplicates.get(phone) ?? 0);
      slots.set(phone, Math.max(1, otherRows));
    }
    return slots;
  }, [duplicateValidation, primarySlots, duplicateSlots]);
  const cardStats = useMemo(() => {
    const stats = {};
    for (const card of allCards) {
      const text = cardTexts[card.key] || "";
      const billing = cardBillings[card.key] || card.defaultBilling || "keep";
      const validation = card.key === duplicateKey ? duplicateValidation : validateReportCategoryNumbers(text, {
        knownNumbers,
        primarySlots: slotsOutsideDuplicates,
        refundableNumbers: billing === "refund" ? refundableNumbers : undefined,
      });
      stats[card.key] = {
        ...validation,
        billing,
        status: cardStatuses[card.key] || card.defaultStatus || (billing === "refund" ? "failed" : "delivered"),
      };
    }
    return stats;
  }, [cardTexts, cardBillings, cardStatuses, allCards, duplicateKey, duplicateValidation, knownNumbers, slotsOutsideDuplicates, refundableNumbers]);

  const recipientCategoryReasons = useMemo(() => {
    const reasons = { ...cardReasons };
    for (const card of allCards) {
      const { status } = cardStats[card.key];
      if (!NOTE_PRESETS[status]) continue;
      const saved = reasons[card.key];
      const defaultNote = status === "failed" ? DEFAULT_FAILURE_NOTES[reportCategoryRole(card.label)] : undefined;
      reasons[card.key] = { ...saved, [status]: saved?.[status] ?? defaultNote ?? "" };
    }
    return reasons;
  }, [allCards, cardStats, cardReasons]);

  const handleChangeCardNote = (key, status, value) => {
    setCardReasons((previous) => ({ ...previous, [key]: { ...previous?.[key], [status]: value } }));
  };

  /* ---------------- 7. Auto-Sync Textarea Handler ---------------- */
  const handleCardTextChange = (cardKey, newText) => {
    setCardTexts((prev) => moveReportCategoryNumbers(prev, cardKey, newText, {
      knownNumbers, primarySlots: slotsOutsideDuplicates, duplicateKey,
    }));
  };

  /* ---------------- 8. Card Billing & Status Controls ---------------- */
  const handleToggleCardBilling = (cardKey) => {
    const nextBilling = cardBillings[cardKey] === "refund" ? "keep" : "refund";
    setCardBillings((prev) => ({
      ...prev,
      [cardKey]: nextBilling,
    }));
    setCustomCards((prev) =>
      prev.map((card) => (card.key === cardKey ? { ...card, defaultBilling: nextBilling } : card))
    );
  };

  const handleChangeCardStatus = (cardKey, nextStatus) => {
    if (!REPORT_DELIVERY_STATUSES.includes(nextStatus)) return;
    setCardStatuses((prev) => ({
      ...prev,
      [cardKey]: nextStatus,
    }));
    setCustomCards((prev) =>
      prev.map((card) => (card.key === cardKey ? { ...card, deliveryStatus: nextStatus } : card))
    );
  };

  /* ---------------- 9. Copy Text to Clipboard (for Excel) ---------------- */
  const [copiedCard, setCopiedCard] = useState(null);
  const handleCopyText = async (cardKey, text, label) => {
    if (!text.trim()) {
      toast.add({ title: `No numbers in ${label}`, type: "info" });
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCard(cardKey);
      toast.add({
        title: `Copied ${label} for Excel`,
        description: "Formatted one number per line. Paste directly into any Excel column.",
        type: "success",
      });
      setTimeout(() => setCopiedCard(null), 2000);
    } catch {
      toast.add({ title: "Failed to copy to clipboard", type: "error" });
    }
  };

  /* ---------------- 10. Modals State ---------------- */
  const [createCategoryModalOpen, setCreateCategoryModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatBilling, setNewCatBilling] = useState("refund");
  const [newCatStatus, setNewCatStatus] = useState("failed");
  const [selectedBookmark, setSelectedBookmark] = useState(null);
  const addCategoryButton = useRef(null);
  const categoryNameInput = useRef(null);
  const addedCategoryField = useRef(null);
  const newCategoryError = categoryNameError(newCatName, allCards);

  const handleOpenCreateCategory = () => {
    addedCategoryField.current = null;
    setNewCatName("");
    setNewCatBilling("refund");
    setNewCatStatus("failed");
    setSelectedBookmark(null);
    setCreateCategoryModalOpen(true);
  };

  const [isSaving, setIsSaving] = useState(false);
  const [isStarting, setIsStarting] = useState(false);

  /* ---------------- 11. Create New Category ---------------- */
  const handleCreateCategory = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (newCategoryError || isSaving) return;
    const trimmed = newCatName.trim();
    const key = `custom_${Date.now()}`;
    const statusLabel = formatReportDeliveryStatus(newCatStatus);
    const newCard = {
      key,
      label: trimmed,
      description: `Custom category with ${statusLabel} status and ${newCatBilling === "refund" ? "Refund" : "Keep Charged"} rule`,
      defaultBilling: newCatBilling,
      deliveryStatus: newCatStatus,
    };
    setCustomCards((prev) => [...prev, newCard]);
    setCardBillings((prev) => ({ ...prev, [key]: newCatBilling }));
    setCardStatuses((prev) => ({ ...prev, [key]: newCatStatus }));
    if (selectedBookmark?.reasons) setCardReasons((prev) => ({ ...prev, [key]: { ...selectedBookmark.reasons } }));
    setCardTexts((prev) => ({ ...prev, [key]: "" }));
    addedCategoryField.current = `numbers-${key}`;
    setCreateCategoryModalOpen(false);
    toast.add({
      title: `Created category "${trimmed}"`,
      description: `${statusLabel} · ${newCatBilling === "refund" ? "Refund Credit" : "Keep Charged"}`,
      type: "success",
    });
  };

  /* ---------------- 12. Delete Custom Category ---------------- */
  const handleDeleteCategory = (catKey, catLabel) => {
    const numbersToReturn = (cardTexts[catKey] || "").trim();
    const returnKey = deliveredKey === catKey ? null : deliveredKey;
    if (numbersToReturn && returnKey) {
      setCardTexts((prev) => ({
        ...prev,
        [returnKey]: prev[returnKey]
          ? `${prev[returnKey]}\n${numbersToReturn}`
          : numbersToReturn,
        [catKey]: "",
      }));
    } else {
      setCardTexts((prev) => ({ ...prev, [catKey]: "" }));
    }
    setCustomCards((prev) => prev.filter((c) => c.key !== catKey));
    setCardOrder(previous => previous.filter(key => key !== catKey));
    setCardReasons((prev) => prev && Object.hasOwn(prev, catKey)
      ? Object.fromEntries(Object.entries(prev).filter(([key]) => key !== catKey))
      : prev);
    toast.add({
      title: `Removed "${catLabel}"`,
      description: numbersToReturn && returnKey ? "Any numbers were returned to Delivered." : undefined,
      type: "info",
    });
  };

  /* ---------------- 13. Campaign Status Transition: Start Campaign ---------------- */
  const handleStartCampaign = async () => {
    try {
      setIsStarting(true);
      await api.patch(`/campaigns/${campaign._id}/status`, { status: "ongoing" });
      toast.add({
        title: "Campaign started",
        description: "Status is now Ongoing. Verification and categorization active.",
        type: "success",
      });
      queryClient.invalidateQueries({ queryKey: ["campaign-detail", campaign._id] });
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
    } catch (err) {
      toast.add({
        title: err?.response?.data?.message || "Failed to start campaign",
        type: "error",
      });
    } finally {
      setIsStarting(false);
    }
  };

  /* ---------------- 14. Save Draft or Publish Report ---------------- */
  // CRITICAL: Builds entries in the EXACT original sequence uploaded by the user!
  const [isDownloading, setIsDownloading] = useState(false);
  const currentEntries = useMemo(() => {
    const entries = buildReportCategoryEntries(originalUploadedNumbers, allCards, cardStats, { duplicateKey, deliveredKey });
    return normalizeDuplicateRows(entries, {
      tabKey: duplicateKey,
      firstTabKey: deliveredKey,
      category: roles.duplicate?.label === DEFAULT_REPORT_CATEGORY_LABELS.duplicate ? undefined : roles.duplicate?.label,
      status: cardStats[duplicateKey]?.status,
      billingAction: isCategorized ? cardStats[duplicateKey]?.billing : undefined,
    });
  }, [allCards, cardStats, deliveredKey, duplicateKey, isCategorized, originalUploadedNumbers, roles]);
  const handleCheckCategories = () => {
    const primaryNumbers = allCards.flatMap((card) => card.key === duplicateKey ? [] : cardStats[card.key].phoneNumbers);
    const tabs = new Map(currentEntries.map(({ rowNumber, tabKey }) => [rowNumber, tabKey]));
    const rows = originalUploadedNumbers.map((row) => row.isDuplicate ? { ...row, initialTab: tabs.get(row.rowNumber) } : row);
    setMissingRows(findUnassignedReportRows(rows, primaryNumbers, cardStats[duplicateKey]?.phoneNumbers ?? [], duplicateKey));
  };

  const duplicateMoves = useMemo(() => {
    const savedTabs = new Map(originalUploadedNumbers.map(({ rowNumber, initialTab }) => [rowNumber, initialTab]));
    return currentEntries.filter((row) => row.duplicateCategoryOverride && savedTabs.get(row.rowNumber) !== row.tabKey);
  }, [currentEntries, originalUploadedNumbers]);
  const categoriesWithIneligibleRefunds = useMemo(() => {
    const categories = new Set();
    if (isCategorized) {
      for (const row of currentEntries) {
        if (row.billingAction === "refund" && row.rowNumber > originalReportRowCount) categories.add(row.tabKey);
      }
    }
    return categories;
  }, [currentEntries, isCategorized, originalReportRowCount]);
  const firstInvalidCard = allCards.find((card) => cardStats[card.key].errorCount > 0 || categoriesWithIneligibleRefunds.has(card.key));
  const validateCategoryBoxes = () => {
    if (!firstInvalidCard) return true;
    document.getElementById(`numbers-${firstInvalidCard.key}`)?.focus();
    return false;
  };
  const creditPlan = useMemo(() => reportCreditPlan(campaign, currentEntries), [campaign, currentEntries]);

  const handleDownloadExcel = async () => {
    setIsDownloading(true);
    try {
      const response = await api.post(`/campaigns/${campaign._id}/recipient-report/export`, {
        entries: currentEntries, spreadsheetColumns: campaign.spreadsheetColumns, excelColumns,
        customTabs: customCards, recipientCategoryLabels: cardLabels,
        recipientCategoryReasons,
        originalEntries: originalUploadedNumbers.map(({ rowNumber, phoneNumber }) => ({ rowNumber, phoneNumber })),
        cards: allCards.map((card) => {
          const billingAction = cardBillings[card.key] || card.defaultBilling || "keep";
          return {
            key: card.key,
            label: cardLabels[card.key] || card.label,
            billingAction,
            deliveryStatus: cardStatuses[card.key] || card.defaultStatus || (billingAction === "refund" ? "failed" : "delivered"),
          };
        }),
      }, { responseType: "blob" });
      downloadReportWorkbook(response);
    } catch (error) {
      let message = "Could not download Excel. Please try again.";
      try {
        const data = error.response?.data;
        const payload = typeof data?.text === "function" ? JSON.parse(await data.text()) : data;
        message = payload?.message || message;
      } catch { /* Use the default message if the response is not JSON. */ }
      toast.add({ title: message, type: "error" });
    } finally { setIsDownloading(false); }
  };

  const handleSave = async (saveMode = "draft", reviewAfterSave = false) => {
    try {
      setIsSaving(true);

      const response = await api.put(`/campaigns/${campaign._id}/recipients-management`, {
        entries: currentEntries,
        customTabs: customCards,
        recipientCategoryLabels: cardLabels,
        recipientCategoryOrder: orderedCards.map(card => card.key),
        recipientCategoryReasons,
        maskReportNumbers: maskNumbers,
        saveMode,
        spreadsheetRevision: savedRevision,
        spreadsheetColumns: campaign.spreadsheetColumns,
        excelColumns,
        status: saveMode === "publish" ? "completed" : undefined,
      });
      window.clearTimeout(draftSaveTimer.current);
      draftStorageQueue.current = draftStorageQueue.current.then(() => removeCampaignDraft(draftKey)).catch(() => {});
      await draftStorageQueue.current;
      setSavedRevision(response.data.data.spreadsheetRevision);
      setServerSnapshot(currentSnapshot);

      if (saveMode === "publish") {
        toast.add({
          title: "Report published & Campaign completed",
          description: `Processed ${number(
            creditPlan.refundCount
          )} refunds (+${number(creditPlan.refundAmount)} credits) to creator wallet.`,
          type: "success",
        });

      } else {
        toast.add({
          title: "Draft saved successfully",
          description: "All categories and numbers are saved.",
          type: "success",
        });
      }

      queryClient.setQueryData(["campaign-editor", campaign._id], response.data.data);
      queryClient.setQueryData(["campaign-report", campaign._id], response.data.data);
      queryClient.invalidateQueries({ queryKey: ["campaign-detail", campaign._id] });
      queryClient.invalidateQueries({ queryKey: ["campaign-report", campaign._id] });
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["admin-campaigns"] });
      if (reviewAfterSave) navigate(`/admin/campaigns/${campaign._id}/report`);
    } catch (err) {
      toast.add({
        title: err?.response?.data?.message || "Failed to save recipient management data",
        type: "error",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const runReportAction = (action) => {
    if (action === "download") return handleDownloadExcel();
    return handleSave("draft", action === "review");
  };
  const requestReportAction = (action) => {
    if (!validateCategoryBoxes()) return;
    if (duplicateMoves.length) {
      setPendingReportAction(action);
      return;
    }
    runReportAction(action);
  };
  const confirmDuplicateMoves = () => {
    const action = pendingReportAction;
    setPendingReportAction(null);
    if (action && validateCategoryBoxes()) runReportAction(action);
  };
  const singleMove = duplicateMoves.length === 1 ? duplicateMoves[0] : null;
  const moveDestination = singleMove && allCards.find((card) => card.key === singleMove.tabKey)?.title;
  const movedRefundCount = duplicateMoves.filter((row) => row.billingAction === "refund").length;

  return (
    <form data-tour="report-editor" id="campaign-recipient-report" className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!isSaving && !isStarting && !pendingReportAction) requestReportAction("review"); }}>
      <section data-tour="report-editor-actions" className="overflow-hidden rounded-xl border border-border bg-card" aria-label="Report controls">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-sm font-semibold text-foreground">Recipient report</h2>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground select-none"><span>{maskNumbers ? "Encrypted numbers" : "Decrypted numbers"}</span><input type="checkbox" role="switch" checked={maskNumbers} disabled={isSaving} onChange={(event) => setMaskNumbers(event.target.checked)} title="Show numbers as 9198XXXXXX10 or 98XXXXXX10 in the campaign creator's report" className="portal-toggle !mt-0" /></label>
            <ExcelColumnsDialog
              columns={campaign.spreadsheetColumns?.length ? campaign.spreadsheetColumns : BASE_COLUMNS}
              value={excelColumns}
              onChange={setExcelColumns}
              disabled={isSaving || isStarting}
              onDownload={() => requestReportAction("download")}
              isDownloading={isDownloading}
              downloadDisabled={originalUploadedNumbers.length === 0}
            />
            {campaign.status === "pending" && <Button type="button" variant="outline" size="sm" onClick={handleStartCampaign} disabled={isStarting || isSaving}>{isStarting ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Start campaign</Button>}
          </div>
          <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {hasLocalEdits && <span role="status" className="mr-auto text-xs text-muted-foreground sm:mr-1">Unsaved changes</span>}
            <Button type="button" variant="ghost" size="sm" onClick={handleReset} disabled={!draftReady || !hasLocalEdits || isSaving || isStarting}><RotateCcw className="size-3.5" /> Reset to saved</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => requestReportAction("draft")} disabled={isSaving || isStarting}>{isSaving ? <Loader2 className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />} Save draft</Button>
            <Button type="button" size="sm" onClick={() => requestReportAction("review")} disabled={isSaving || isStarting || originalUploadedNumbers.length === 0} className="w-full sm:w-auto"><CheckCircle2 className="size-3.5" /> {published(campaign) ? "Update & review report" : "Save & review report"}</Button>
          </div>
        </div>
        {firstInvalidCard && (
          <p role="status" className="px-4 pb-3 text-xs text-destructive">
            Fix the highlighted categories before saving or downloading.
          </p>
        )}
        <div data-tour="report-editor-summary" className="border-t border-border bg-muted/15 p-3">
          <OverviewMetricCards columns={3} className="overview-metrics-compact" label="Report editor summary" items={[
            { label: "Audience", value: originalUploadedNumbers.length, caption: "Submitted recipients", icon: Users, accent: true },
            { label: "Charged", value: creditPlan.chargedAmount, caption: creditCaption(creditPlan.buttonBreakdown?.charged), icon: Wallet },
            { label: "Refund", value: creditPlan.refundAmount, caption: creditCaption(creditPlan.buttonBreakdown?.refund), icon: RotateCcw },
          ]} />
        </div>
      </section>

      <OriginalUploadPreview numbers={allContactsText} count={originalUploadedNumbers.length} actions={
        <Button type="button" variant="ghost" size="xs" onClick={() => handleCopyText("all", allContactsText, "All Contacts")} disabled={!allContactsText}>
          {copiedCard === "all" ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copiedCard === "all" ? "Copied" : "Copy list"}
        </Button>
      } />

      <div data-tour="report-categories" className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="col-span-full flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Recipient categories</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Dialog onOpenChange={(open) => { if (open) handleCheckCategories(); }}>
              <DialogTrigger render={<Button type="button" variant="ghost" size="sm" disabled={!draftReady || isSaving || originalUploadedNumbers.length === 0} />}>
                <ListChecks className="size-3.5" /> Check categories
              </DialogTrigger>
              <DialogContent showCloseButton={false} className="gap-5 rounded-2xl p-5 sm:max-w-md">
                <DialogHeader className="gap-2 pr-6">
                  <DialogTitle>{missingRows.length ? "Missing numbers" : "All numbers are categorized"}</DialogTitle>
                  <DialogDescription>
                    {missingRows.length
                      ? `${number(missingRows.length)} of ${number(originalUploadedNumbers.length)} rows from the original upload need a category.`
                      : "Every row from the original upload is assigned to a category."}
                  </DialogDescription>
                </DialogHeader>
                {missingRows.length > 0 && (
                  <textarea
                    readOnly rows={Math.min(missingRows.length, 8)} spellCheck={false}
                    aria-label="Missing original upload rows and phone numbers"
                    value={missingRows.map(({ rowNumber, phoneNumber }) => `Row ${rowNumber} · ${phoneNumber}`).join("\n")}
                    className="w-full resize-none rounded-lg border border-input bg-muted/20 px-3 py-2 font-mono text-xs leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                  />
                )}
                <DialogFooter showCloseButton className="-m-5 mt-0 rounded-b-2xl p-4" />
              </DialogContent>
            </Dialog>
            <Button ref={addCategoryButton} type="button" variant="outline" size="sm" onClick={handleOpenCreateCategory} disabled={isSaving}><Plus className="size-3.5" /> Add category</Button>
          </div>
        </div>
        {orderedCards.map((card, index) => {
          const stat = cardStats[card.key];
          const isRefund = stat.billing === "refund";
          const statusColor = DELIVERY_STATUS_DETAILS[stat.status]?.color;
          const text = cardTexts[card.key] || "";
          const isCustom = card.key.startsWith("custom_");
          const { title } = card;
          const saved = savedCategories.data?.find(item => item.name.toLowerCase() === title.toLowerCase());
          const reasons = recipientCategoryReasons[card.key] || {};
          const isBookmarked = Boolean(saved && saved.status === stat.status && saved.billing === stat.billing &&
            REPORT_DELIVERY_STATUSES.every(status => (saved.reasons?.[status] || "") === (reasons[status]?.trim() || "")));
          const bookmarkLabel = isBookmarked ? "Remove bookmark for " + title : "Save " + title + " for future campaigns";
          const fieldId = `numbers-${card.key}`;
          const hasIneligibleRefunds = categoriesWithIneligibleRefunds.has(card.key);
          const hasErrors = stat.errorCount > 0 || hasIneligibleRefunds;
          return <ReportCategoryCard key={card.key} title={title} description={card.description} count={stat.phoneNumbers.length} fieldId={fieldId}
            categoryKey={card.key} dropTarget={dropTarget === card.key}
            reorderHandle={<Button type="button" variant="ghost" size="icon-xs" disabled={!draftReady || isSaving}
              className="touch-none cursor-grab text-muted-foreground active:cursor-grabbing"
              aria-label={`Reorder ${title}, position ${index + 1} of ${orderedCards.length}. Use arrow keys to move.`}
              title="Drag to reorder or use the arrow keys"
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={event => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) setDropTarget(pointerTarget(event));
              }}
              onPointerUp={event => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) moveCard(card.key, pointerTarget(event));
                setDropTarget(null);
              }}
              onLostPointerCapture={() => setDropTarget(null)}
              onKeyDown={event => {
                const offset = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
                if (!offset) return;
                event.preventDefault();
                moveCard(card.key, orderedCards[index + offset]?.key);
              }}><GripVertical className="size-4" /></Button>}
            renameDisabled={isSaving} onRename={() => { setRenameCard(card.key); setRenameValue(title); }}
            actions={<>
              {isCustom && <Button type="button" variant="ghost" size="icon-xs" aria-label={bookmarkLabel} title={bookmarkLabel}
                aria-pressed={isBookmarked} disabled={bookmark.isPending || savedCategories.isLoading}
                onClick={() => bookmark.mutate({ category: { name: title, status: stat.status, billing: stat.billing, reasons }, removeId: isBookmarked ? saved.id : undefined })}>
                <Bookmark className={`size-3.5 ${isBookmarked ? "fill-current text-primary" : ""}`} />
              </Button>}
              <Button type="button" variant="ghost" size="xs" onClick={() => handleCopyText(card.key, text, card.label)} disabled={!text.trim()} aria-label={"Copy " + title + " for Excel"}>{copiedCard === card.key ? <Check className="size-3" /> : <Copy className="size-3" />}{copiedCard === card.key ? "Copied" : "Copy"}</Button>
              {isCustom && <Button type="button" variant="ghost" size="icon-xs" onClick={() => handleDeleteCategory(card.key, card.label)} disabled={isSaving} aria-label={"Delete " + title} className="text-muted-foreground hover:text-destructive"><Trash2 className="size-3.5" /></Button>}
            </>}
            controls={<>
              <Select
                value={stat.status}
                items={DELIVERY_STATUS_OPTIONS}
                onValueChange={(nextValue) => {
                  if (nextValue && nextValue !== stat.status) handleChangeCardStatus(card.key, nextValue);
                }}
                disabled={isSaving}
              >
                <SelectTrigger
                  aria-label={"Delivery status for " + title}
                  size="sm"
                  className={`h-8 min-w-32 rounded-lg px-2.5 text-[11px] font-medium shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 ${statusColor || "border-input text-foreground"}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false}>
                  {REPORT_DELIVERY_STATUSES.map((status) => <SelectItem key={status} value={status} className="text-xs">{formatReportDeliveryStatus(status)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select
                value={stat.billing}
                items={CREDIT_STATUS_OPTIONS}
                onValueChange={(nextValue) => {
                  if (nextValue && nextValue !== stat.billing) handleToggleCardBilling(card.key);
                }}
                disabled={isSaving}
              >
                <SelectTrigger
                  aria-label={"Credit status for " + title}
                  size="sm"
                  className={"h-8 min-w-34 rounded-lg px-2.5 text-[11px] font-medium shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 " + (isRefund ? "border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300" : "border-input text-foreground")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false}>
                  {CREDIT_STATUS_OPTIONS.map(({ value, label }) => <SelectItem key={value} value={value} className="text-xs">{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </>}
          >
            <ReportCategoryNumbers id={fieldId} value={text}
              onChange={(event) => handleCardTextChange(card.key, event.target.value)}
              disabled={isSaving} hasErrors={hasErrors}
            />
            {hasErrors && (
              <div id={`${fieldId}-errors`} className="space-y-1 text-xs text-destructive">
                {hasIneligibleRefunds && <p>Set this category to Charged to keep rows added after upload.</p>}
                {stat.errors.length > 0 && <ul className="space-y-1">
                  {stat.errors.map(({ lineNumber, message }) => <li key={lineNumber}>Line {lineNumber} · {message}</li>)}
                </ul>}
                {stat.errorCount > stat.errors.length && <p>{number(stat.errorCount - stat.errors.length)} more invalid lines.</p>}
              </div>
            )}
            <CategoryNoteField card={card} status={stat.status} value={recipientCategoryReasons[card.key]?.[stat.status] ?? ""}
              onChange={(value) => handleChangeCardNote(card.key, stat.status, value)} hasNumbers={stat.phoneNumbers.length > 0} disabled={isSaving} />
          </ReportCategoryCard>;
        })}
      </div>

      <AlertDialog open={Boolean(pendingReportAction)} onOpenChange={(open) => { if (!open) setPendingReportAction(null); }}>
        <AlertDialogContent initialFocus={goBackRef}>
          <AlertDialogHeader>
            <AlertDialogTitle>{singleMove ? "Move this duplicate row?" : `Move ${number(duplicateMoves.length)} duplicate rows?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {singleMove
                ? `This number was uploaded more than once. The extra row will move to ${moveDestination} and be marked ${movedRefundCount ? "Refunded" : "Charged"}.`
                : `These numbers were uploaded more than once. The extra rows will use their new categories’ delivery status. ${number(duplicateMoves.length - movedRefundCount)} will be marked Charged and ${number(movedRefundCount)} Refunded.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={goBackRef} type="button">Go back</AlertDialogCancel>
            <AlertDialogAction type="button" onClick={confirmDuplicateMoves}>Move and {pendingReportAction === "download" ? "download" : "save"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={Boolean(renameCard)} onOpenChange={(open) => !open && setRenameCard(null)}>
        <DialogContent className="gap-5 rounded-2xl p-5 sm:max-w-sm">
          <DialogHeader className="gap-1.5 pr-6">
            <DialogTitle className="text-base font-semibold leading-6">Rename category</DialogTitle>
            <DialogDescription className="text-xs leading-5">This name appears in the Excel report.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="category-name" className="block text-xs font-medium text-foreground">Category name</label>
            <Input
              id="category-name" className="h-10 rounded-lg bg-background px-3 focus-visible:ring-2 focus-visible:ring-ring/20"
              value={renameValue} onChange={(event) => setRenameValue(event.target.value)}
              aria-invalid={Boolean(renameError)} aria-describedby={renameError ? "category-name-error" : undefined}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.stopPropagation();
                  handleRenameCard();
                }
              }}
            />
            {renameError && <p id="category-name-error" className="text-xs text-destructive">{renameError}</p>}
          </div>
          <DialogFooter className="m-0 flex-row justify-end rounded-none border-0 bg-transparent p-0">
            <Button type="button" size="sm" variant="ghost" onClick={() => setRenameCard(null)}>Cancel</Button>
            <Button type="button" size="sm" disabled={Boolean(renameError)} onClick={handleRenameCard}>Apply name</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={createCategoryModalOpen} onOpenChange={setCreateCategoryModalOpen}>
        <DialogContent
          initialFocus={categoryNameInput}
          finalFocus={() => document.getElementById(addedCategoryField.current) || addCategoryButton.current}
          className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-md [&>[data-slot=dialog-close]]:right-3 [&>[data-slot=dialog-close]]:top-3"
        >
          <DialogHeader className="shrink-0 gap-1.5 border-b border-border px-5 pt-4 pb-3 pr-12">
            <DialogTitle className="text-base font-semibold leading-6">Add category</DialogTitle>
            <DialogDescription className="text-xs leading-5">The category name appears in the report and Excel.</DialogDescription>
          </DialogHeader>
          <form className="flex min-h-0 flex-col" onSubmit={handleCreateCategory}>
            <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4">
              {savedCategories.isError && <Button type="button" variant="outline" size="sm" onClick={() => savedCategories.refetch()}>Retry loading saved categories</Button>}
              {savedCategories.data?.length > 0 && <label className="block space-y-2 text-xs font-semibold">
                <span className="flex items-center gap-2"><Bookmark className="size-3.5" /> Saved categories</span>
                <select className="h-10 w-full rounded-lg border border-input bg-background px-3" value={selectedBookmark?.id || ""}
                  onChange={(event) => {
                    const item = savedCategories.data.find(category => category.id === event.target.value);
                    setSelectedBookmark(item);
                    setNewCatName(item?.name || "");
                    setNewCatStatus(item?.status || "failed");
                    setNewCatBilling(item?.billing || "refund");
                  }}>
                  <option value="">Create a new category</option>
                  {savedCategories.data.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>}
              <div className="space-y-2">
                <label htmlFor="new-category-name" className="block text-xs font-semibold text-foreground">Category name</label>
                <Input
                  id="new-category-name"
                  ref={categoryNameInput}
                  placeholder="e.g. Awaiting confirmation"
                  autoComplete="off"
                  maxLength={MAX_CATEGORY_NAME_LENGTH}
                  value={newCatName}
                  onChange={(event) => setNewCatName(event.target.value)}
                  aria-invalid={Boolean(newCatName && newCategoryError) || undefined}
                  aria-describedby={newCatName && newCategoryError ? "new-category-name-error" : undefined}
                  className="h-10 bg-background px-3 [@media(forced-colors:none)]:focus-visible:outline-none! focus-visible:ring-1 focus-visible:ring-ring aria-invalid:ring-0 aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:ring-1 aria-invalid:focus-visible:ring-destructive"
                />
                {newCatName && newCategoryError && <p id="new-category-name-error" role="alert" className="text-xs text-destructive">{newCategoryError}</p>}
              </div>
              <CategoryChoices name="new-category-status" title="Delivery status" options={CATEGORY_DELIVERY_OPTIONS} value={newCatStatus} onChange={setNewCatStatus} />
              <CategoryChoices name="new-category-billing" title="Credit status" options={CREDIT_STATUS_OPTIONS} value={newCatBilling} onChange={setNewCatBilling} />
            </div>
            <DialogFooter className="m-0 shrink-0 flex-row justify-end gap-2 rounded-none border-border bg-muted/25 px-5 py-3">
              <Button type="button" size="sm" variant="ghost" onClick={() => setCreateCategoryModalOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={Boolean(newCategoryError) || isSaving}>Add category</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ───────────────── MODAL 2: ADMIN CONFIRMATION FOR REFUND & COMPLETE ───────────────── */}
    </form>
  );
}
