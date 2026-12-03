import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { mockApi, samplePasskeys } from "./mock-api";

/**
 * Screenshots of the main login pages for design review (docs/home/design.md),
 * light and dark, desktop and phone, at 2x. Written to docs/screenshots/.
 */
const OUT = "docs/screenshots";
const POKER = "https://poker.deskdrawer.work/t/team-standup";
const ada = { id: "u1", email: "ada@example.com", name: "Ada Lovelace" };

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 860 },
  { name: "mobile", width: 390, height: 844 },
] as const;
const SCHEMES = ["light", "dark"] as const;

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  // Icons are web components that load their SVGs after first paint.
  await page.waitForFunction(() =>
    [...document.querySelectorAll("wa-icon")].every((icon) =>
      icon.shadowRoot?.querySelector("svg"),
    ),
  );
}

const PAGES: { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: "sign-in",
    open: async (page) => {
      await mockApi(page, { passkeys: true });
      await page.goto(`/login?return_to=${encodeURIComponent(POKER)}`);
      await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
      await page.getByLabel("Email address").fill("ada@example.com");
      await page.getByLabel("Email address").blur();
    },
  },
  {
    // M6: with Google configured (the button and its note after a cancel).
    name: "sign-in-google",
    open: async (page) => {
      await mockApi(page, { google: true, passkeys: true });
      await page.goto(`/login?return_to=${encodeURIComponent(POKER)}&error=access_denied`);
      await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
      await expect(page.getByText("Google sign-in was cancelled.")).toBeVisible();
    },
  },
  {
    name: "code-entry",
    open: async (page) => {
      await mockApi(page);
      await page.goto(`/login?return_to=${encodeURIComponent(POKER)}`);
      await page.getByLabel("Email address").fill("ada@example.com");
      await page.getByRole("button", { name: "Continue with email" }).click();
      await page.getByLabel("6-digit code").fill("419");
      await page.getByLabel("6-digit code").blur();
    },
  },
  {
    name: "returning",
    open: async (page) => {
      await mockApi(page, { user: ada, holdContinue: true });
      await page.goto(`/continue?return_to=${encodeURIComponent(POKER)}`);
    },
  },
  {
    name: "account",
    open: async (page) => {
      await mockApi(page, { user: ada, passkeys: true, passkeyList: samplePasskeys() });
      await page.goto("/account");
      await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
      await expect(page.getByRole("list", { name: "Passkeys" }).getByRole("listitem")).toHaveCount(
        2,
      );
    },
  },
  {
    // M6: Google connected, back from Connect.
    name: "account-google",
    open: async (page) => {
      await mockApi(page, {
        user: ada,
        google: true,
        googleAccount: { email: "ada.lovelace@gmail.com", connectedAt: Date.now() },
        passkeys: true,
        passkeyList: samplePasskeys(),
      });
      await page.goto("/account?google=connected");
      await expect(page.getByText("Connected as ada.lovelace@gmail.com")).toBeVisible();
      await expect(page.getByText("Google connected.")).toBeVisible();
    },
  },
  {
    name: "passkey-offer",
    open: async (page) => {
      // The offer needs a device that can make a passkey.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
        },
      });
      await mockApi(page, { user: ada, passkeys: true, holdContinue: true });
      await page.goto(`/continue?return_to=${encodeURIComponent(POKER)}&after=email`);
      await expect(page.getByRole("heading", { name: "Sign in faster next time?" })).toBeVisible();
    },
  },
];

mkdirSync(OUT, { recursive: true });

for (const scheme of SCHEMES) {
  for (const viewport of VIEWPORTS) {
    test.describe(`${scheme} ${viewport.name}`, () => {
      test.use({
        colorScheme: scheme,
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 2,
        // Freezes the handoff's lift so the mark is in the picture.
        reducedMotion: "reduce",
        hasTouch: viewport.name === "mobile",
        isMobile: viewport.name === "mobile",
      });
      for (const shot of PAGES) {
        test(shot.name, async ({ page }) => {
          await shot.open(page);
          await settle(page);
          await page.screenshot({
            path: `${OUT}/${shot.name}-${scheme}-${viewport.name}.png`,
            fullPage: true,
          });
        });
      }
    });
  }
}
