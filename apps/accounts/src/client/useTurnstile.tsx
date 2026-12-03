import { type ReactNode, useCallback, useEffect, useState } from "react";

/**
 * Cloudflare Turnstile for the request that sends email. Off (no widget, no
 * token needed) when /api/config has no site key. The widget's box reserves
 * its 65 px so nothing jumps (design 3.1). Ported from Tidemark's hook.
 */

interface TurnstileApi {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<TurnstileApi> | undefined;

function loadTurnstile(): Promise<TurnstileApi> {
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile failed to load"));
    script.onerror = () => {
      scriptPromise = undefined; // allow a retry on the next mount
      reject(new Error("Turnstile failed to load"));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

export interface TurnstileState {
  /** True while the check is on and not yet passed. */
  blocking: boolean;
  token: string | null;
  /** The widget, or null when Turnstile is off. */
  widget: ReactNode;
  /** Tokens are single-use: call after every submission. */
  reset: () => void;
}

/**
 * @param siteKey null when off; undefined while the config is still loading
 *   (the box is reserved but nothing renders yet).
 */
export function useTurnstile(siteKey: string | null | undefined, action: string): TurnstileState {
  const [token, setToken] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [loadError, setLoadError] = useState(false);
  // A callback ref: states that hide and re-show the widget mount a new box.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `generation` renders a fresh widget.
  useEffect(() => {
    setToken(null);
    if (!siteKey || !container) return;
    let widgetId: string | undefined;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled) return;
        setLoadError(false);
        widgetId = turnstile.render(container, {
          sitekey: siteKey,
          action,
          theme: document.documentElement.classList.contains("wa-dark") ? "dark" : "light",
          size: "flexible",
          callback: (t: string) => setToken(t),
          "expired-callback": () => setToken(null),
          "error-callback": () => setToken(null),
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, [siteKey, action, generation, container]);

  const reset = useCallback(() => {
    setToken(null);
    setGeneration((g) => g + 1);
  }, []);

  return {
    // Not while the config is loading: with Turnstile off (the usual case)
    // the form must work at once; with it on, the Worker refuses a missing token.
    blocking: !!siteKey && !token,
    token,
    widget: siteKey ? (
      <div>
        <div ref={setContainer} className="dd-turnstile" />
        {loadError ? (
          <p className="dd-small">
            The “I'm human” check couldn't load. Turn off content blockers for this site and reload.
          </p>
        ) : null}
      </div>
    ) : null,
    reset,
  };
}
