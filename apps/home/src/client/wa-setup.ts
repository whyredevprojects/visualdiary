import { setIconPath } from "@awesome.me/webawesome/dist/utilities/base-path.js";

// Icons are self-hosted (public/icons/fa, see scripts/copy-icons.mjs) so the
// CSP can stay connect-src 'self'. Must run before any component loads.
setIconPath("/icons/fa");
