export const environment = {
  production: false,
  // `ng serve` proxies /parties/* and /api/* to `wrangler dev` (proxy.conf.json), so the room
  // WebSocket and the session cookie share the page's origin, as in production.
  partyHost: location.host,
};
