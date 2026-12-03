/**
 * Full-page screenshots of the home page for review: signed-out and
 * signed-in (as Ada Lovelace, through the fake accounts service's dev
 * sign-in form), light and dark, desktop and a 390 px phone, at
 * deviceScaleFactor 2. Written to docs/screenshots/.
 *
 * Needs a dev server running the fake accounts service, e.g. the e2e one:
 *   pnpm run e2e:server        # in one terminal (port 5197)
 *   node scripts/screenshots.ts [baseURL]
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const baseURL = process.argv[2] ?? "http://localhost:5197";
const outDir = path.resolve(import.meta.dirname, "../docs/screenshots");
mkdirSync(outDir, { recursive: true });

const viewports = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const;

const browser = await chromium.launch();
try {
  for (const signedIn of [false, true]) {
    for (const scheme of ["light", "dark"] as const) {
      for (const [device, viewport] of Object.entries(viewports)) {
        const context = await browser.newContext({
          viewport,
          deviceScaleFactor: 2,
          colorScheme: scheme,
          reducedMotion: "reduce",
          locale: "en-GB",
        });
        if (signedIn) {
          const res = await context.request.post(`${baseURL}/api/auth/dev-login`, {
            headers: { Origin: baseURL },
            form: { email: "ada@example.com", name: "Ada Lovelace", next: "/" },
            maxRedirects: 0,
          });
          if (res.status() !== 303) throw new Error(`dev sign-in failed: ${res.status()}`);
        }
        const page = await context.newPage();
        await page.goto(baseURL);
        await page.getByRole("heading", { level: 1 }).waitFor();
        await page.evaluate(() => document.fonts.ready);
        // Let Web Awesome upgrade its elements and load the icons.
        await page.waitForLoadState("networkidle");
        const file = `home-${signedIn ? "signed-in" : "signed-out"}-${scheme}-${device}.png`;
        await page.screenshot({ path: path.join(outDir, file), fullPage: true });
        console.log(`docs/screenshots/${file}`);
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
