/**
 * What Planning Poker keeps in this browser for whoever uses it: the display name and observer
 * choice for quick rooms, the quick-room peer id, and which confidence-check rounds this tab has
 * seen. Cleared when a different account signs in on this origin (signed out in one Desk Drawer
 * app, in as someone else in another), so the next person doesn't inherit any of it.
 */
const LOCAL_KEYS = ["pp-name", "pp-observer", "pp-peer-id"];
const SESSION_PREFIX = "pp-check-seen-";

export function clearLocalData(): void {
  try {
    for (const key of LOCAL_KEYS) localStorage.removeItem(key);
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(SESSION_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable: there is nothing kept to clear.
  }
}
