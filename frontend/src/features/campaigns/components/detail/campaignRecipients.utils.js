import { campaignContactRows } from "../../../../../../shared/campaignContacts.js";

export function buildCampaignContacts(campaign) {
  return campaign ? campaignContactRows(campaign) : [];
}

export function filterCampaignContacts(contacts, { search, focusedPhone, entrySource, numberMarks }) {
  const query = search.trim().toLowerCase();
  if (focusedPhone) return contacts.filter((row) => row.phoneNumber.replace(/\D/g, "") === focusedPhone);
  return contacts.filter((row) =>
    row.phoneNumber.toLowerCase().includes(query) &&
    (entrySource === "all" || (numberMarks.get(row.rowNumber) ?? 0) === Number(entrySource))
  );
}

export function getRepeatedCampaigns(row, currentCampaignId, campaignsById) {
  if (!row?.campaignIds?.length || !campaignsById) return [];
  const currentId = currentCampaignId ? String(currentCampaignId) : "";
  return row.campaignIds
    .filter((cid) => cid !== currentId)
    .map((cid) => campaignsById[cid])
    .filter(Boolean);
}
