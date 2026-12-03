/**
 * The fake Google as a local server for the Playwright suite
 * (playwright.config.ts starts it next to the Worker). `.dev.vars.e2e` sets
 * GOOGLE_OAUTH_ORIGIN to it, so the e2e Worker sends the browser here for
 * consent and calls it for the token and the profile; the endpoints are
 * ./fake-google-core.ts, the same ones the workerd API tests use.
 *
 * The browser only ever navigates here (a top-level redirect), so the login
 * page's Content-Security-Policy is untouched, as with the real Google.
 *
 * Test-only control endpoints:
 * - `POST /__next` with a GoogleIdentity, or `{ "deny": true }`: what the
 *   next consent does (default: ADA).
 * - `GET /health`.
 *
 * Runs with Node's built-in type stripping, like ./server.ts.
 */

import { createServer, type IncomingMessage } from "node:http";
import { type Consent, FakeGoogle } from "./fake-google-core.ts";

const FAKE_GOOGLE_PORT = Number(process.env.FAKE_GOOGLE_PORT ?? 5195);
/** Must match GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in .dev.vars.e2e. */
const client = { id: "e2e-client.apps.googleusercontent.com", secret: "e2e-only-google-secret" };

const google = new FakeGoogle(client);

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${FAKE_GOOGLE_PORT}`);
    if (url.pathname === "/health") {
      res.writeHead(200).end("ok");
      return;
    }
    if (url.pathname === "/__next" && req.method === "POST") {
      const next = JSON.parse((await body(req)).toString() || "{}") as Consent | { deny: true };
      google.next = typeof next === "object" && "deny" in next ? "deny" : next;
      res.writeHead(204).end();
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    const payload = req.method === "GET" || req.method === "HEAD" ? undefined : await body(req);
    const answer = await google.handle(
      new Request(url, {
        method: req.method ?? "GET",
        headers,
        ...(payload ? { body: new Uint8Array(payload) } : {}),
      }),
    );
    if (!answer) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
});

server.listen(FAKE_GOOGLE_PORT, "localhost");
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
