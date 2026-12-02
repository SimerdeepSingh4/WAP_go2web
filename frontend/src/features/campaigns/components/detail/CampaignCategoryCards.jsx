import { useState, useMemo, useEffect, useRef } from "react";
import {
  Users,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Plus,
  Trash2,
  FileSpreadsheet,
  Play,
  Loader2,
  Pencil,
  FolderPlus,
  RotateCcw,
  Wallet,
  Info,
  Send,
  CircleAlert,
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
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { initialCampaignReportRows, originalCampaignEntries } from "../../../../../../shared/campaignContacts.js";
import { BASE_COLUMNS, REPORT_DELIVERY_STATUSES, formatReportDeliveryStatus, normalizeDuplicateRows } from "@campaign-sheet";
import { number, published } from "@/lib/format";
import OverviewMetricCards from "@/features/dashboard/components/OverviewMetricCards";
import { useAuth } from "@/features/auth/hooks/useAuth";  
import { readCampaignDraft, removeCampaignDraft, writeCampaignDraft } from "../../lib/draftStorage";
import { countReportNumbers, findMovedDuplicateRows, findUnassignedReportRows, validateReportCategoryNumbers } from "../../lib/reportCategoryNumbers";
import { reportCreditPlan } from "../../lib/reportPreview";
import OriginalUploadPreview from "../report/OriginalUploadPreview";
import ExcelColumnsDialog from "../report/ExcelColumnsDialog";

const digits = (v) => String(v ?? "").replace(/\D/g, "") || String(v ?? "").trim();

function creditCaption(breakdown) {
  if (!breakdown) return "Credits";
  return `${number(breakdown.base)} base + ${number(breakdown.button)} button credits`;
}

const DELIVERY_STATUS_DETAILS = {
  delivered: { icon: CheckCircle2, description: "Delivery was confirmed.", color: "border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300" },
  sent: { icon: Send, description: "Sent and awaiting delivery confirmation.", color: "border-sky-200 text-sky-700 dark:border-sky-800 dark:text-sky-300" },
  congestion: { icon: CircleAlert, description: "Delivery was affected by congestion.", color: "border-amber-200 text-amber-700 dark:border-amber-800 dark:text-amber-300" },
  failed: { icon: XCircle, description: "The message failed to send or deliver.", color: "border-rose-200 text-rose-700 dark:border-rose-800 dark:text-rose-300" },
};
const DELIVERY_STATUS_OPTIONS = REPORT_DELIVERY_STATUSES.map((value) => ({
  value, label: `Status: ${formatReportDeliveryStatus(value)}`,
}));

const MAX_CATEGORY_NAME_LENGTH = 80;

const DEFAULT_CARDS = [
  {
    key: "delivered",
    label: "Delivered / Valid Numbers",
    title: "Delivered / valid",
    description: "Successfully delivered messages to recipient",
    defaultBilling: "keep",
    defaultStatus: "delivered",
  },
  {
    key: "duplicate",
    label: "Duplicate Numbers",
    title: "Duplicates",
    description: "Duplicate numbers detected in submission",
    defaultBilling: "refund",
    defaultStatus: "failed",
  },
  {
    key: "wrong",
    label: "Wrong Numbers",
    title: "Wrong numbers",
    description: "Invalid format, wrong country code or wrong number",
    defaultBilling: "refund",
    defaultStatus: "failed",
  },
  {
    key: "non_whatsapp",
    label: "Not on WhatsApp Numbers",
    title: "Not on WhatsApp",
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
  if (cards.some(({ key, label, title }) => key !== currentKey && (
    label.trim().toLowerCase() === normalized || title.trim().toLowerCase() === normalized
  ))) return "A category with this name already exists.";
  return "";
}

export default function CampaignCategoryCards({ campaign }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const adminId = user?.id || user?._id;
  const draftKey = `admin-report-cards:${adminId}:${campaign._id}`;
  const [draftReady, setDraftReady] = useState(false);
  const draftSaveTimer = useRef(null);
  const draftStorageQueue = useRef(Promise.resolve());

  const isCategorized = Boolean(campaign.campaignCreditCharge || campaign.category === "CAMPAIGN");

  /* ---------------- 1. Extract Original Upload Sequence ---------------- */
  // Preserves the EXACT sequence in which the user uploaded their phone numbers
  const originalUploadedNumbers = useMemo(() => {
    const rows = campaign.recipientEntries?.length ? campaign.recipientEntries : initialCampaignReportRows(campaign);
    const sorted = [...rows].sort((a, b) => Number(a.rowNumber) - Number(b.rowNumber));
    return normalizeDuplicateRows(sorted).map((entry) => ({
      ...entry,
      rowNumber: Number(entry.rowNumber),
      phoneNumber: digits(entry.phoneNumber),
      initialTab: entry.tabKey || (entry.status === "failed" ? "wrong" : "delivered"),
    }));
  }, [campaign]);

  const { knownNumbers, primarySlots, duplicateSlots } = useMemo(() => {
    const knownNumbers = new Set();
    const primarySlots = new Map();
    const duplicateSlots = new Map();
    for (const { phoneNumber, initialTab, isDuplicate } of originalUploadedNumbers) {
      knownNumbers.add(phoneNumber);
      const slots = isDuplicate || initialTab === "duplicate" ? duplicateSlots : primarySlots;
      slots.set(phoneNumber, (slots.get(phoneNumber) ?? 0) + 1);
    }
    return { knownNumbers, primarySlots, duplicateSlots };
  }, [originalUploadedNumbers]);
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
  // Keep explicit reasons from saved reports and older browser drafts.
  const [cardReasons, setCardReasons] = useState(campaign.recipientCategoryReasons);
  const [maskNumbers, setMaskNumbers] = useState(campaign.maskReportNumbers !== false);
  const [excelColumns, setExcelColumns] = useState(campaign.excelColumns ?? null);
  const [savedRevision, setSavedRevision] = useState(campaign.spreadsheetRevision || 0);
  const [renameCard, setRenameCard] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const allCards = useMemo(() => {
    return [...DEFAULT_CARDS, ...customCards].map((card) => ({
      ...card,
      label: cardLabels[card.key] || card.label,
      title: cardLabels[card.key] || card.title || card.label,
      defaultStatus: card.defaultStatus || card.deliveryStatus || ((card.defaultBilling || card.billingAction) === "refund" ? "failed" : "delivered"),
    }));
  }, [customCards, cardLabels]);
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
      const target = buckets[item.initialTab] ? item.initialTab : "delivered";
      buckets[target].push(item.phoneNumber);
    }

    const texts = {};
    for (const [key, nums] of Object.entries(buckets)) {
      texts[key] = nums.join("\n");
    }
    return texts;
  });

  const currentSnapshot = useMemo(
    () => JSON.stringify({ customCards, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns }),
    [customCards, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns]
  );
  const [serverSnapshot, setServerSnapshot] = useState(currentSnapshot);
  const hasLocalEdits = currentSnapshot !== serverSnapshot;
  const [missingRows, setMissingRows] = useState([]);
  const [pendingReportAction, setPendingReportAction] = useState(null);
  const goBackRef = useRef(null);

  const handleReset = () => {
    const saved = JSON.parse(serverSnapshot);
    window.clearTimeout(draftSaveTimer.current);
    setCustomCards(saved.customCards);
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
    if (!draftReady) return undefined;
    window.clearTimeout(draftSaveTimer.current);
    if (!hasLocalEdits) {
      draftStorageQueue.current = draftStorageQueue.current.then(() => removeCampaignDraft(draftKey)).catch(() => {});
      return undefined;
    }
    draftSaveTimer.current = window.setTimeout(() => {
      draftStorageQueue.current = draftStorageQueue.current.then(() => (
        writeCampaignDraft(draftKey, { customCards, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns })
      )).catch(() => {});
    }, 250);
    return () => window.clearTimeout(draftSaveTimer.current);
  }, [draftReady, draftKey, hasLocalEdits, customCards, cardLabels, cardReasons, cardBillings, cardStatuses, cardTexts, maskNumbers, excelColumns]);

  // Read-only all contacts text
  const allContactsText = useMemo(() => {
    return originalUploadedNumbers.map((item) => item.phoneNumber).join("\n");
  }, [originalUploadedNumbers]);

  /* ---------------- 5. Parse Number Counts per Card ---------------- */
  const cardStats = useMemo(() => {
    const stats = {};
    const duplicateBilling = cardBillings.duplicate || "refund";
    const duplicateValidation = validateReportCategoryNumbers(cardTexts.duplicate || "", {
      knownNumbers,
      duplicateSlots,
      refundableNumbers: duplicateBilling === "refund" ? refundableNumbers : undefined,
    });
    const keptDuplicates = countReportNumbers(duplicateValidation.phoneNumbers);
    const slotsOutsideDuplicates = new Map(primarySlots);
    for (const [phone, count] of duplicateSlots) {
      const otherRows = (primarySlots.get(phone) ?? 0) + count - (keptDuplicates.get(phone) ?? 0);
      slotsOutsideDuplicates.set(phone, Math.max(1, otherRows));
    }
    for (const card of allCards) {
      const text = cardTexts[card.key] || "";
      const billing = cardBillings[card.key] || card.defaultBilling || "keep";
      const validation = card.key === "duplicate" ? duplicateValidation : validateReportCategoryNumbers(text, {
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
  }, [cardTexts, cardBillings, cardStatuses, allCards, knownNumbers, primarySlots, duplicateSlots, refundableNumbers]);

  /* ---------------- 7. Auto-Sync Textarea Handler ---------------- */
  // When admin pastes/types into cardKey:
  // Removes those numbers from other cards so each number is in exactly one bucket
  const handleCardTextChange = (cardKey, newText) => {
    if (cardKey === "duplicate") {
      setCardTexts((prev) => ({ ...prev, [cardKey]: newText }));
      return;
    }
    const { phoneNumbers } = validateReportCategoryNumbers(newText, { knownNumbers, primarySlots });
    const pastedNumbers = new Set(phoneNumbers);

    setCardTexts((prev) => {
      const next = { ...prev, [cardKey]: newText };

      // Auto-sync: remove any of these numbers from other cards
      for (const otherKey of Object.keys(prev)) {
        if (otherKey === cardKey || otherKey === "duplicate") continue;
        const currentOtherText = prev[otherKey] || "";
        if (!currentOtherText.trim()) continue;

        const filteredLines = currentOtherText
          .split(/\r\n?|\n/)
          .filter((line) => !pastedNumbers.has(line.trim()));

        next[otherKey] = filteredLines.join("\n");
      }
      return next;
    });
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
  const [newCatStatusTouched, setNewCatStatusTouched] = useState(false);
  const newCategoryError = categoryNameError(newCatName, allCards);

  const handleOpenCreateCategory = () => {
    setNewCatName("");
    setNewCatBilling("refund");
    setNewCatStatus("failed");
    setNewCatStatusTouched(false);
    setCreateCategoryModalOpen(true);
  };

  const [isSaving, setIsSaving] = useState(false);
  const [isStarting, setIsStarting] = useState(false);

  /* ---------------- 11. Create New Category ---------------- */
  const handleCreateCategory = () => {
    if (newCategoryError) return;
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
    setCardTexts((prev) => ({ ...prev, [key]: "" }));
    setNewCatName("");
    setNewCatBilling("refund");
    setNewCatStatus("failed");
    setNewCatStatusTouched(false);
    setCreateCategoryModalOpen(false);
    toast.add({
      title: `Created category "${trimmed}"`,
      description: `${statusLabel} · ${newCatBilling === "refund" ? "Refund Credit" : "Keep Charged"}`,
      type: "success",
    });
  };

  /* ---------------- 12. Delete Custom Category ---------------- */
  const handleDeleteCategory = (catKey, catLabel) => {
    // Return any numbers in this card to "delivered"
    const numbersToReturn = (cardTexts[catKey] || "").trim();
    if (numbersToReturn) {
      setCardTexts((prev) => ({
        ...prev,
        delivered: prev.delivered
          ? `${prev.delivered}\n${numbersToReturn}`
          : numbersToReturn,
        [catKey]: "",
      }));
    }
    setCustomCards((prev) => prev.filter((c) => c.key !== catKey));
    setCardReasons((prev) => prev && Object.hasOwn(prev, catKey)
      ? Object.fromEntries(Object.entries(prev).filter(([key]) => key !== catKey))
      : prev);
    toast.add({
      title: `Removed "${catLabel}"`,
      description: "Any numbers were returned to Delivered.",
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
      // Build a reverse map from phoneNumber -> { cardKey, cardLabel, billingAction, status }
      const phoneToCardMap = new Map();
      const cardDefaults = new Map();
      const assignedOutsideDuplicates = new Set();
      for (const card of allCards) {
        const { billing, status, phoneNumbers } = cardStats[card.key];
        const cardInfo = {
          cardKey: card.key,
          cardLabel: card.label,
          billingAction: billing,
          status,
        };
        cardDefaults.set(card.key, cardInfo);

        for (const phone of phoneNumbers) {
          if (card.key !== "duplicate") assignedOutsideDuplicates.add(phone);
          if (card.key === "duplicate" && phoneToCardMap.has(phone)) continue;
          phoneToCardMap.set(phone, cardInfo);
        }
      }

      const fallbackCard = cardDefaults.get("delivered") || {
        cardKey: "delivered",
        cardLabel: "Delivered / Valid Numbers",
        billingAction: "keep",
        status: "delivered",
      };

      // Reconstruct final entries in the EXACT uploaded sequence
      const finalEntries = [];
      const accountedPhones = new Set();
      const movedDuplicates = findMovedDuplicateRows(originalUploadedNumbers, assignedOutsideDuplicates, cardStats.duplicate.phoneNumbers);

      for (const item of originalUploadedNumbers) {
        const phone = item.phoneNumber;
        accountedPhones.add(phone);
        const cardInfo = phoneToCardMap.get(phone) || fallbackCard;

        finalEntries.push({
          notes: item.notes || "",
          cells: item.cells || {},
          rowNumber: item.rowNumber,
          phoneNumber: phone,
          status: cardInfo.status,
          classification: cardInfo.cardKey,
          category: cardInfo.cardLabel,
          tabKey: cardInfo.cardKey,
          billingAction: cardInfo.billingAction,
          ...(movedDuplicates.has(item.rowNumber) ? { duplicateCategoryOverride: true } : {}),
        });
      }

      // If admin pasted extra new numbers that weren't in the original upload, append them
      let nextRow = finalEntries.reduce((max, row) => Math.max(max, row.rowNumber), 0) + 1;
      for (const [phone, cardInfo] of phoneToCardMap.entries()) {
        if (!accountedPhones.has(phone)) {
          finalEntries.push({
            rowNumber: nextRow++,
            phoneNumber: phone,
            status: cardInfo.status,
            classification: cardInfo.cardKey,
            category: cardInfo.cardLabel,
            tabKey: cardInfo.cardKey,
            billingAction: cardInfo.billingAction,
          });
        }
      }

      const duplicateCard = cardDefaults.get("duplicate");
      return normalizeDuplicateRows(finalEntries, {
        status: duplicateCard?.status,
        billingAction: isCategorized ? duplicateCard?.billingAction : undefined,
      });
  }, [allCards, cardStats, isCategorized, originalUploadedNumbers]);
  const handleCheckCategories = () => {
    const primaryNumbers = allCards.flatMap((card) => card.key === "duplicate" ? [] : cardStats[card.key].phoneNumbers);
    const tabs = new Map(currentEntries.map(({ rowNumber, tabKey }) => [rowNumber, tabKey]));
    const rows = originalUploadedNumbers.map((row) => row.isDuplicate ? { ...row, initialTab: tabs.get(row.rowNumber) } : row);
    setMissingRows(findUnassignedReportRows(rows, primaryNumbers, cardStats.duplicate.phoneNumbers));
  };

  const duplicateMoves = useMemo(() => {
    const savedOverrides = new Map();
    for (const row of originalUploadedNumbers) {
      if (row.duplicateCategoryOverride) savedOverrides.set(row.rowNumber, row.initialTab);
    }
    return currentEntries.filter((row) => row.duplicateCategoryOverride && savedOverrides.get(row.rowNumber) !== row.tabKey);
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
        recipientCategoryReasons: cardReasons,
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
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "campaign-recipients.xlsx";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
        recipientCategoryReasons: cardReasons,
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
            <Button type="button" variant="outline" size="sm" onClick={handleOpenCreateCategory} disabled={isSaving}><Plus className="size-3.5" /> Add category</Button>
          </div>
        </div>
        {allCards.map((card) => {
          const stat = cardStats[card.key];
          const isRefund = stat.billing === "refund";
          const statusColor = DELIVERY_STATUS_DETAILS[stat.status]?.color;
          const text = cardTexts[card.key] || "";
          const isCustom = card.key.startsWith("custom_");
          const { title } = card;
          const fieldId = `numbers-${card.key}`;
          const hasIneligibleRefunds = categoriesWithIneligibleRefunds.has(card.key);
          const hasErrors = stat.errorCount > 0 || hasIneligibleRefunds;
          return <section key={card.key} className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex min-w-0 items-center gap-2"><Button type="button" variant="ghost" size="icon-xs" disabled={isSaving} aria-label={"Rename " + title} title="Rename category" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => { setRenameCard(card.key); setRenameValue(title); }}><Pencil className="size-3" /></Button><h3 className="text-sm font-medium text-foreground" title={card.description}>{title}</h3><span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums">{number(stat.phoneNumbers.length)}</span></div>
              <div className="flex items-center gap-1"><Button type="button" variant="ghost" size="xs" onClick={() => handleCopyText(card.key, text, card.label)} disabled={!text.trim()} aria-label={"Copy " + title + " for Excel"}>{copiedCard === card.key ? <Check className="size-3" /> : <Copy className="size-3" />}{copiedCard === card.key ? "Copied" : "Copy"}</Button>{isCustom && <Button type="button" variant="ghost" size="icon-xs" onClick={() => handleDeleteCategory(card.key, card.label)} disabled={isSaving} aria-label={"Delete " + title} className="text-muted-foreground hover:text-destructive"><Trash2 className="size-3.5" /></Button>}</div>
            </div>
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={fieldId} className="text-[11px] text-muted-foreground">Phone numbers<span className="sr-only"> for {title}</span></label>
                <div className="flex flex-wrap items-center gap-2">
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
                    items={[
                      { value: "keep", label: "Charged" },
                      { value: "refund", label: "Refunded" },
                    ]}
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
                      <SelectItem value="keep" className="text-xs">Charged</SelectItem>
                      <SelectItem value="refund" className="text-xs">Refunded</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <textarea
                data-slot="textarea" id={fieldId} rows={5} value={text}
                onChange={(event) => handleCardTextChange(card.key, event.target.value)}
                disabled={isSaving} spellCheck={false} autoCorrect="off" autoCapitalize="none" inputMode="numeric"
                placeholder="Enter one number per line, 10 to 12 digits each"
                aria-invalid={hasErrors || undefined}
                aria-describedby={hasErrors ? `${fieldId}-errors` : undefined}
                className="block h-36 min-h-28 max-h-64 w-full resize-y overflow-y-auto rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs leading-6 text-foreground outline-none transition-colors placeholder:font-sans placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-60 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/20"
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
            </div>
          </section>;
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
            <DialogDescription className="text-xs leading-5">Shown in the published report.</DialogDescription>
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
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-2xl p-0 shadow-xl sm:max-w-[480px] [&>[data-slot=dialog-close]]:right-4 [&>[data-slot=dialog-close]]:top-4">
          <DialogHeader className="gap-4 px-5 pt-6 pr-14 sm:px-6 sm:pr-14">
            <div className="flex size-10 items-center justify-center rounded-xl border border-primary/15 bg-primary/5 text-primary">
              <FolderPlus className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <DialogTitle className="text-lg font-semibold leading-6 tracking-tight">Add category</DialogTitle>
              <DialogDescription className="text-sm leading-5">
                Organize numbers and choose delivery status and credit billing.
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="space-y-6 px-5 py-6 sm:px-6">
            <div className="space-y-2">
              <label htmlFor="new-category-name" className="block text-sm font-medium text-foreground">Category name</label>
              <Input
                id="new-category-name"
                placeholder="e.g. Server timeout"
                aria-invalid={Boolean(newCatName && newCategoryError)}
                aria-describedby={newCatName && newCategoryError ? "new-category-name-error" : undefined}
                autoComplete="off"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    handleCreateCategory();
                  }
                }}
                className="h-11 rounded-lg bg-background px-3 focus-visible:ring-2 focus-visible:ring-ring/20"
              />
              {newCatName && newCategoryError && <p id="new-category-name-error" className="text-xs text-destructive">{newCategoryError}</p>}
            </div>

            <fieldset>
              <legend className="mb-3 text-sm font-medium text-foreground">Delivery status</legend>
              <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
                {REPORT_DELIVERY_STATUSES.map((value) => {
                  const { description, icon: Icon } = DELIVERY_STATUS_DETAILS[value];
                  const title = formatReportDeliveryStatus(value);
                  return (
                    <label key={value} className="relative cursor-pointer">
                      <input
                        type="radio"
                        name="new-category-status"
                        value={value}
                        checked={newCatStatus === value}
                        onChange={() => {
                          setNewCatStatus(value);
                          setNewCatStatusTouched(true);
                        }}
                        aria-label={title}
                        aria-describedby={`new-category-status-${value}-description`}
                        className="peer sr-only"
                      />
                      <span className="flex h-full flex-col rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-muted/30 peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/30 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background">
                        <span className="mb-2.5 flex items-center justify-between" aria-hidden="true">
                          <Icon className={`size-5 ${newCatStatus === value ? "text-primary" : "text-muted-foreground"}`} />
                          <span className={`flex size-4 items-center justify-center rounded-full border ${newCatStatus === value ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"}`}>
                            {newCatStatus === value && <Check className="size-2.5" strokeWidth={3} />}
                          </span>
                        </span>
                        <span className="text-sm font-semibold text-foreground">{title}</span>
                        <span id={`new-category-status-${value}-description`} className="mt-1 text-xs leading-5 text-muted-foreground">{description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <fieldset>
              <legend className="mb-3 text-sm font-medium text-foreground">Credit status</legend>
              <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
                {[
                  { value: "refund", title: "Refunded", description: "Return credits to the creator’s wallet.", icon: RotateCcw },
                  { value: "keep", title: "Charged", description: "Keep these numbers billed as delivery.", icon: Wallet },
                ].map(({ value, title, description, icon: Icon }) => (
                  <label key={value} className="relative cursor-pointer">
                    <input
                      type="radio"
                      name="new-category-billing"
                      value={value}
                      checked={newCatBilling === value}
                      onChange={() => {
                        setNewCatBilling(value);
                        if (!newCatStatusTouched) {
                          setNewCatStatus(value === "refund" ? "failed" : "delivered");
                        }
                      }}
                      aria-label={title}
                      aria-describedby={`new-category-billing-${value}-description`}
                      className="peer sr-only"
                    />
                    <span className="flex h-full flex-col rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-muted/30 peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/30 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background">
                      <span className="mb-2.5 flex items-center justify-between" aria-hidden="true">
                        <Icon className={`size-5 ${newCatBilling === value ? "text-primary" : "text-muted-foreground"}`} />
                        <span className={`flex size-4 items-center justify-center rounded-full border ${newCatBilling === value ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"}`}>
                          {newCatBilling === value && <Check className="size-2.5" strokeWidth={3} />}
                        </span>
                      </span>
                      <span className="text-sm font-semibold text-foreground">{title}</span>
                      <span id={`new-category-billing-${value}-description`} className="mt-1 text-xs leading-5 text-muted-foreground">{description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              Credits are updated when you publish the report.
            </p>
          </div>

          <DialogFooter className="m-0 flex-row justify-end gap-2.5 rounded-none border-border bg-muted/25 px-5 py-4 sm:px-6">
            <Button type="button" variant="outline" className="h-10 px-4" onClick={() => setCreateCategoryModalOpen(false)}>
              Cancel
            </Button>
            <Button type="button" className="h-10 gap-2 px-4" onClick={handleCreateCategory} disabled={Boolean(newCategoryError)}>
              <Plus className="size-4" aria-hidden="true" />
              Create category
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ───────────────── MODAL 2: ADMIN CONFIRMATION FOR REFUND & COMPLETE ───────────────── */}
    </form>
  );
}
