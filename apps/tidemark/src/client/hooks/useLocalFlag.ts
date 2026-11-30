import { useCallback, useState } from "react";

/** A per-device boolean in localStorage (dismissed hints and the like). */
export function useLocalFlag(key: string): [boolean, () => void] {
  const storageKey = `tm-flag:${key}`;
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  });
  const set = useCallback(() => {
    setValue(true);
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // Private mode: the hint simply comes back next time.
    }
  }, [storageKey]);
  return [value, set];
}
