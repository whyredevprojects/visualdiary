import "./wa-setup";
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/home-theme.css";
import "./styles/app.css";
import "./wa-components";
import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { pageFor } from "../shared/pages";
import { BOOT_ELEMENT_ID, type BootData } from "../shared/viewer";
import { App } from "./App";

/** The signed-in viewer, when the Worker inlined one (src/worker/pages.ts). */
function readBoot(): BootData | null {
  const text = document.getElementById(BOOT_ELEMENT_ID)?.textContent;
  if (!text) return null;
  try {
    return JSON.parse(text) as BootData;
  } catch {
    return null;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

const boot = readBoot();
const app = (
  <StrictMode>
    <App page={pageFor(window.location.pathname)} boot={boot} />
  </StrictMode>
);

// Prerendered (signed-out) pages arrive with their markup: hydrate it. The
// signed-in shell, and every page under `vite dev`, arrive empty: render.
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
