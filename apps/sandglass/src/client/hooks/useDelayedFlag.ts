import { useEffect, useState } from "react";

/** True once `active` has stayed true for `ms` (skeletons appear after 300 ms). */
export function useDelayedFlag(active: boolean, ms = 300): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return shown;
}
