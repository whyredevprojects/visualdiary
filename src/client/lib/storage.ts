/**
 * localStorage for per-browser conveniences only (e.g. the last team you
 * opened). Storage can be unavailable (private mode, blocked cookies), so
 * every access is guarded and callers must cope with `null`.
 */

export function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Non-essential; ignore.
  }
}

export const LAST_TEAM_KEY = "visualdiary:lastTeam";
