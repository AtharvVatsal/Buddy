import { cn } from "@/lib/cn";
import type { DataRow } from "./dataFlow";

const COLUMNS = ["Kind of data", "Collected", "Kept on this computer", "Given to your agents", "Sent for AI reasoning"] as const;

/** A table where there is room for one; below that each kind is a block with its answers named. The roles stay a table's. */
export function DataTable({ rows }: { rows: DataRow[] }) {
  return (
    <table role="table" aria-label="Where each kind of data goes" className="block w-full text-meta lg:table lg:table-fixed">
      <thead role="rowgroup" className="sr-only lg:not-sr-only lg:table-header-group">
        <tr role="row">
          {COLUMNS.map((c, i) => (
            <th key={c} role="columnheader" scope="col" className={cn("border-b border-line-strong pb-2 pr-4 text-left align-bottom font-medium text-muted", i === 0 ? "w-[28%]" : "w-[18%]")}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block lg:table-row-group">
        {rows.map((r) => (
          <tr key={r.id} role="row" className="block border-t border-line py-3 first:border-t-0 first:pt-0 lg:table-row lg:first:border-t-0">
            <th role="rowheader" scope="row" className="block text-left font-normal lg:table-cell lg:border-t lg:border-line lg:py-3 lg:pr-4 lg:align-top">
              <span className="block text-ui font-semibold text-fg">{r.kind}</span>
              <span className="mt-0.5 block text-muted">{r.what}</span>
            </th>
            {([r.collected, r.kept, r.agents, r.model] as const).map((text, i) => (
              <td key={COLUMNS[i + 1]} role="cell" className="mt-1.5 grid grid-cols-[9.5rem_minmax(0,1fr)] gap-x-3 text-fg lg:mt-0 lg:table-cell lg:border-t lg:border-line lg:py-3 lg:pr-4 lg:align-top">
                <span className="text-muted lg:hidden">{COLUMNS[i + 1]}</span>
                <span>{text}</span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
