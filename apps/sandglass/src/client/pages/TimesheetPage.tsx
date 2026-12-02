/**
 * Timesheet for one pay period (route /timesheet/:periodStart?). OWNED BY THE `timesheet_history` SLICE. Stub from the foundation: replace freely
 * (keep the export name, the router imports it lazily).
 */

import { PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export function TimesheetPage() {
  usePageTitle("Timesheet");
  return (
    <div className="wa-stack wa-gap-l">
      <PageHeader title="Timesheet" />
      <p className="sg-quiet">Coming soon.</p>
    </div>
  );
}
