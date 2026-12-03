/**
 * Who is looking at the page, as far as the home app needs to know. The
 * Worker resolves it (src/worker/viewer.ts) and hands it to the client in
 * the page itself, so the signed-in drawer never flashes the signed-out one.
 */
export interface Viewer {
  id: string;
  /** Display name; empty when the account has none yet. */
  name: string;
  email: string;
}

/**
 * The JSON the Worker inlines into a signed-in page as
 * `<script type="application/json" id="dd-boot">`. A data block, not a
 * script, so `script-src 'self'` holds.
 */
export interface BootData {
  viewer: Viewer;
  /** Where the account page and sign-in live (central login, accounts Worker). */
  accountsUrl: string;
}

export const BOOT_ELEMENT_ID = "dd-boot";

/** "Ada" from "Ada Lovelace"; the address's local part when there's no name. */
export function firstName(viewer: Viewer): string {
  const name = viewer.name.trim();
  if (name) return name.split(/\s+/)[0] ?? name;
  return viewer.email.split("@")[0] ?? viewer.email;
}

/** One upper-case letter for the avatar. */
export function initial(viewer: Viewer): string {
  const source = viewer.name.trim() || viewer.email;
  return (Array.from(source)[0] ?? "?").toLocaleUpperCase("en");
}
