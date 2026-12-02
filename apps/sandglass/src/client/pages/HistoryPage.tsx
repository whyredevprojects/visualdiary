/**
 * History: month calendar and day list (route /history?month=). OWNED BY THE `timesheet_history` SLICE. Stub from the foundation: replace freely
 * (keep the export name, the router imports it lazily).
 */

import { PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export function HistoryPage() {
  usePageTitle("History");
  return (
    <div className="wa-stack wa-gap-l">
      <PageHeader title="History" />
      <p className="sg-quiet">Coming soon.</p>
    </div>
  );
}
