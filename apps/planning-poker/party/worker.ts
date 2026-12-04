import { routePartykitRequest } from "partyserver";
import { app } from "./api/app";
import type { Env } from "./api/env";
import { gatePartyRequest } from "./gate";

export { RoomLobby } from "./lobby";
export { PlanningPoker } from "./server";

/*
 * Static assets (the Angular app) are served by Workers Static Assets before this handler
 * runs; only /api/* and /parties/* reach it (`run_worker_first` in wrangler.jsonc).
 */
export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) return app.fetch(request, env, ctx);
    if (pathname.startsWith("/parties/")) {
      const gated = await gatePartyRequest(request, env);
      if (gated instanceof Response) return gated;
      return (await routePartykitRequest(gated, env)) ?? new Response("Not Found", { status: 404 });
    }
    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
