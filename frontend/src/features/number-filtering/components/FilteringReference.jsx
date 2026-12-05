import RecordReference from "@/components/ui/RecordReference";
import { filteringRequestReference } from "../../../../../shared/numberFiltering.js";

export default function FilteringReference({ request, id: explicitId, compact = true, to }) {
  const raw = explicitId || (typeof request === "string" ? request : request?.filteringId || request?.id || request?._id || "");
  const id = filteringRequestReference(raw);
  return <RecordReference id={id} prefix="FLT" label="Filtering ID" compact={compact} to={to} />;
}
