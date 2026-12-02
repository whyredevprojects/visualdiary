/**
 * Tag management (route /tags). OWNED BY THE `stats_tags` SLICE. Stub from the foundation: replace freely
 * (keep the export name, the router imports it lazily).
 */

import { PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export function TagsPage() {
  usePageTitle("Tags");
  return (
    <div className="wa-stack wa-gap-l">
      <PageHeader title="Tags" />
      <p className="sg-quiet">Coming soon.</p>
    </div>
  );
}
