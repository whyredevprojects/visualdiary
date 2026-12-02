/**
 * Stats for a range (route /stats?range=&key=). OWNED BY THE `stats_tags` SLICE. Stub from the foundation: replace freely
 * (keep the export name, the router imports it lazily).
 */

import { PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export function StatsPage() {
  usePageTitle("Stats");
  return (
    <div className="wa-stack wa-gap-l">
      <PageHeader title="Stats" />
      <p className="sg-quiet">Coming soon.</p>
    </div>
  );
}
