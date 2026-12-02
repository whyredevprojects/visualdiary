/**
 * Settings (route /settings, behind the avatar). OWNED BY THE `settings_pwa` SLICE. Stub from the foundation: replace freely
 * (keep the export name, the router imports it lazily).
 */

import { PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";

export function SettingsPage() {
  usePageTitle("Settings");
  return (
    <div className="wa-stack wa-gap-l">
      <PageHeader title="Settings" />
      <p className="sg-quiet">Coming soon.</p>
    </div>
  );
}
