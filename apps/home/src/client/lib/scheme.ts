import { useEffect, useState } from "react";

export type Scheme = "system" | "light" | "dark";

/** Defined by public/theme-init.js, which runs before first paint. */
declare global {
  interface Window {
    ddSetScheme?: (pref: Scheme) => void;
    ddGetScheme?: () => Scheme;
    ddOnScheme?: (listener: (pref: Scheme) => void) => () => void;
  }
}

/**
 * The saved appearance choice, kept in step across every control on the
 * page. Starts as "system" so a prerendered page hydrates without a
 * mismatch, then reads the real value.
 */
export function useScheme(): [Scheme, (next: Scheme) => void] {
  const [scheme, setScheme] = useState<Scheme>("system");
  useEffect(() => {
    setScheme(window.ddGetScheme?.() ?? "system");
    return window.ddOnScheme?.(setScheme);
  }, []);
  return [scheme, (next) => window.ddSetScheme?.(next)];
}

export const SCHEMES: readonly { value: Scheme; label: string; icon: string }[] = [
  { value: "system", label: "System", icon: "circle-half-stroke" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
];
