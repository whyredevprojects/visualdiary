import { appAuthRoutes, describeError, HttpError, withSetCookies } from "@workspace/accounts/app";
import { Hono } from "hono";
import { pageFor } from "../shared/pages";
import type { AppEnv } from "./env";
import { accountUrl, signInUrl } from "./login";
import { isHtml, signedInPage, signedOutPage } from "./pages";
import { getViewer } from "./viewer";

/*
 * The Worker runs before static assets for every request (wrangler.jsonc,
 * `run_worker_first: true`), so it can:
 *   - send www.deskdrawer.work to the apex,
 *   - redirect /login (and old /sign-in, /account bookmarks) to the accounts
 *     Worker,
 *   - answer the shared account routes at /api/auth (appAuthRoutes()),
 *   - serve each HTML page in its signed-in or signed-out form.
 * Everything else is passed to the assets binding untouched.
 */
export const app = new Hono<AppEnv>();

// www → apex, same path and query. Permanent: the apex is the only home.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.hostname.startsWith("www.")) {
    return c.redirect(`${c.env.APP_ORIGIN}${url.pathname}${url.search}`, 301);
  }
  await next();
});

// The same security headers as public/_headers, on every response the Worker
// returns, whether or not the assets layer already added them. The CSP is
// left out under `vite dev`, whose client injects inline scripts.
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Origin-Agent-Cluster": "?1",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

app.use("*", async (c, next) => {
  await next();
  const res = new Response(c.res.body, c.res);
  const headers: Record<string, string> = import.meta.env.DEV
    ? SECURITY_HEADERS
    : { ...SECURITY_HEADERS, "Content-Security-Policy": CONTENT_SECURITY_POLICY };
  for (const [name, value] of Object.entries(headers)) {
    if (!res.headers.has(name)) res.headers.set(name, value);
  }
  c.res = res;
});

// Sign-in lives on the accounts Worker (central-login-plan.md §1). Short
// URL: deskdrawer.work/login. `next` is a path on this app to come back to.
for (const [path, mode] of [
  ["/login", undefined],
  ["/sign-in", undefined],
  ["/sign-up", "signup"],
] as const) {
  app.get(path, async (c) => {
    c.header("Cache-Control", "no-store");
    return c.redirect(await signInUrl(c.env, c.req.query("next"), mode), 302);
  });
}

app.get("/account", (c) => c.redirect(accountUrl(c.env), 302));

// The central account system: `GET /session`, `POST /sign-out` (suite-wide),
// `POST /update-user`, `GET /login` and, with the fake bound, the dev
// sign-in form. Applies its own same-origin check.
app.route("/api/auth", appAuthRoutes());

app.all("/api/*", (c) =>
  c.json({ error: { code: "not_found", message: "No such endpoint." } }, 404),
);

// Pages and files. HTML pages are prerendered for signed-out visitors;
// a signed-in viewer gets the same file as a shell the client fills in.
app.all("*", async (c) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return c.env.ASSETS.fetch(c.req.raw);
  let res = await c.env.ASSETS.fetch(c.req.raw);
  if (import.meta.env.DEV && res.status === 404 && !isHtml(res)) {
    // `vite dev` serves only index.html (no prerendered pages, no 404.html);
    // the client renders whichever page the path names.
    res = await devShell(c.req.raw, c.env.ASSETS);
  }
  if (res.status !== 304 && !isHtml(res)) return res;
  const { viewer, setCookie } = await getViewer(c.req.raw, c.env);
  if (!viewer) return res.status === 304 ? res : signedOutPage(res);
  // The browser may hold the signed-out copy: a 304 would keep it, and has no
  // body to rewrite, so fetch the page afresh without conditional headers.
  if (res.status === 304) {
    res = await c.env.ASSETS.fetch(new Request(c.req.url));
    if (!isHtml(res)) return withSetCookies(new Response(res.body, res), setCookie);
  }
  // A renewed session cookie rides on the page response.
  return withSetCookies(signedInPage(res, { viewer, accountsUrl: c.env.ACCOUNTS_URL }), setCookie);
});

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: { code: err.code, message: err.message } }, err.status);
  }
  console.error("Unhandled error", describeError(err));
  return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
});

/** Dev only: the index.html shell for a page path, 404 for unknown ones. */
async function devShell(request: Request, assets: Fetcher): Promise<Response> {
  const url = new URL(request.url);
  const accept = request.headers.get("Accept") ?? "";
  if (!accept.includes("text/html")) return new Response("Not found", { status: 404 });
  const shell = await assets.fetch(new Request(new URL("/", url), { headers: request.headers }));
  const status = pageFor(url.pathname) === "not-found" ? 404 : shell.status;
  return new Response(shell.body, { status, headers: shell.headers });
}
