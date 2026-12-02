/**
 * Now: the countdown, punches, today's timeline, needs-review banner. OWNED BY THE `now` SLICE. Stub from the foundation: replace freely
 * (keep the export name, the router imports it lazily).
 */

import { PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export function NowPage() {
  usePageTitle("Now");
  return (
    <div className="wa-stack wa-gap-l">
      <PageHeader title="Now" />
      <p className="sg-quiet">Coming soon.</p>
    </div>
  );
}
