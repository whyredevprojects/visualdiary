import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { app } from "../src/worker/app";
import type { Env } from "../src/worker/env";

export const ORIGIN = "https://home.test";

/** A prerendered page, as the assets layer would serve it. */
export const PAGE_HTML = `<!doctype html>
<html lang="en"><head><title>Desk Drawer</title></head>
<body><div id="root"><h1>Small tools for the working day.</h1></div></body></html>`;

/**
 * Stands in for the assets binding: `/`, `/about` and `/privacy` are pages,
 * `/favicon.svg` is a file, anything else is the 404 page.
 */
export const fakeAssets = {
  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === "/favicon.svg") {
      return new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } });
    }
    const known = ["/", "/about", "/privacy"].includes(pathname);
    if (known && request.headers.get("If-None-Match") === '"v1"') {
      return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
    }
    return new Response(PAGE_HTML, {
      status: known ? 200 : 404,
      headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"v1"' },
    });
  },
} as unknown as Fetcher;

/** Sends a request to the Worker with the test bindings and fake assets. */
export async function send(
  path: string,
  init: RequestInit = {},
  overrides: Partial<Env> = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await app.fetch(
    new Request(new URL(path, ORIGIN), init),
    { ...(env as unknown as Env), ASSETS: fakeAssets, ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

/** The cookie that signs the request in as the dev stub viewer. */
export const SIGNED_IN = { Cookie: "dd_stub_viewer=1" };
