import { setIconPath } from "@awesome.me/webawesome/dist/utilities/base-path.js";

// Icons are served from our own origin (public/icons/fa, copied by scripts/copy-icons.mjs at
// build time) instead of Font Awesome's CDN.
setIconPath("/icons/fa");

// Web Awesome elements used on the landing page (and the room). Room-only elements are
// registered in room/web-awesome.ts so they load with the lazy room chunk.
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/icon/icon.js";
import "@awesome.me/webawesome/dist/components/divider/divider.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import { bootstrapApplication } from "@angular/platform-browser";
import { App } from "./app/app";
import { appConfig } from "./app/app.config";

// Bootstrap
bootstrapApplication(App, appConfig).catch((err) => console.error(err));
