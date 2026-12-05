import { useDeferredValue, useMemo, useState } from "react";
import { Users } from "lucide-react";
import { DataTable, SearchBox } from "@/features/dashboard/components/shared";
import { number } from "@/lib/format";
import { filteringRequestReference } from "../../../../../shared/numberFiltering.js";
import { getSubmittedFilteringRows } from "../lib/filteringEditor";
import FilteringNumberActions from "./FilteringNumberActions";

const columns = [
  { key: "rowNumber", label: "Submitted row", render: row => <span className="tabular-nums">{number(row.rowNumber)}</span> },
  { key: "phoneNumber", label: "Phone number", render: row => <span className="font-mono">{row.phoneNumber}</span> },
];

export default function FilteringSubmittedNumbers({ request }) {
  const [search, setSearch] = useState("");
  const keyword = useDeferredValue(search.trim());
  const submittedRows = useMemo(() => getSubmittedFilteringRows(request), [request]);
  const rows = useMemo(() => keyword ? submittedRows.filter(row => row.phoneNumber.includes(keyword)) : submittedRows, [submittedRows, keyword]);
  const numbers = useMemo(() => keyword ? rows.map(row => row.phoneNumber).join("\n") : request.submittedNumbers, [rows, keyword, request.submittedNumbers]);
  const fileName = `${filteringRequestReference(request.id)}-uploaded${keyword ? "-search-results" : ""}.csv`;

  return (
    <section className="filtering-history" aria-labelledby="filtering-submitted-numbers">
      <header className="filtering-history-toolbar">
        <div className="filtering-panel-header">
          <Users className="filtering-panel-icon" aria-hidden="true" />
          <div>
            <h2 id="filtering-submitted-numbers">Uploaded numbers</h2>
            <p>{number(request.submittedRowCount)} submitted {request.submittedRowCount === 1 ? "number" : "numbers"}</p>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SearchBox label="Search uploaded numbers" value={search} onChange={setSearch} />
          <FilteringNumberActions numbers={numbers} csvRows={rows} fileName={fileName} />
        </div>
      </header>
      <DataTable
        key={keyword}
        caption="Uploaded numbers"
        rows={rows}
        columns={columns}
        pageSize={10}
        compact
        emptyTitle={keyword ? "No matching numbers" : "No numbers submitted"}
        emptyDescription={keyword ? "Try another phone number." : "This request has no uploaded numbers."}
      />
    </section>
  );
}
