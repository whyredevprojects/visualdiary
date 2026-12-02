import { useEffect } from "react";

/**
 * Sets the browser tab title to "<title> · Sandglass" while mounted. The
 * Now screen passes the hours in hand ("3:12 in hand") so desktop users can
 * see it from another tab.
 */
export function usePageTitle(title: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · Sandglass` : "Sandglass";
  }, [title]);
  useEffect(
    () => () => {
      document.title = "Sandglass";
    },
    [],
  );
}
