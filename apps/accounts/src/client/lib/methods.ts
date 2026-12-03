/**
 * The sign-in method used last on this browser, for the "Last used" tag
 * (design 3.1). Nothing is reordered by it.
 */
export type Method = "email" | "google" | "passkey";

const KEY = "dd:last-method";

export function rememberMethod(method: Method): void {
  try {
    localStorage.setItem(KEY, method);
  } catch {
    // Storage blocked: no tag next time.
  }
}

export function lastMethod(): Method | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "email" || value === "google" || value === "passkey" ? value : null;
  } catch {
    return null;
  }
}
