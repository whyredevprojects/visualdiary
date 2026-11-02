import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { PublicConfigDto } from "../../shared/api-types";
import { api } from "../lib/api";

/**
 * Cloudflare Turnstile ("I'm human" check) for forms that send email or
 * create accounts. When the server has no Turnstile keys, `required` is
 * false and the hook renders nothing.
 * https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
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

function usePublicConfig() {
  return useQuery({
    queryKey: ["config"],
    queryFn: () => api<PublicConfigDto>("GET", "/config"),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export const TURNSTILE_HEADER = "X-Turnstile-Token";

export interface TurnstileState {
  /** True while the check is enabled and not yet passed. */
  blocking: boolean;
  /** The widget, or null when Turnstile is off. */
  widget: ReactNode;
  /** better-auth `fetchOptions` carrying the token. */
  fetchOptions: { headers: Record<string, string> } | undefined;
  /** Tokens are single-use: call after every submission. */
  reset: () => void;
}

export function useTurnstile(action: string): TurnstileState {
  const config = usePublicConfig();
  const siteKey = config.data?.turnstileSiteKey ?? null;
  const [token, setToken] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [loadError, setLoadError] = useState(false);
  // A callback ref (element in state) rather than useRef: forms that hide
  // and re-show the widget (tabs, "use a different email") mount a new
  // container, and the effect must run again for it.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `generation` re-renders a fresh widget.
  useEffect(() => {
    // Any (re)render of the widget starts without a token: they are
    // single-use and bound to the widget that issued them.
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
          theme: "auto",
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

  // If the config can't be loaded we can't tell whether a check is needed;
  // block (rather than send a request the server would reject) and offer a
  // retry.
  if (config.isError) {
    return {
      blocking: true,
      widget: (
        <p className="text-xs text-danger">
          Couldn't load the sign-in check.{" "}
          <button type="button" className="underline" onClick={() => void config.refetch()}>
            Try again
          </button>
        </p>
      ),
      fetchOptions: undefined,
      reset,
    };
  }

  const required = siteKey !== null || config.isPending;
  return {
    blocking: required && !token,
    widget: required ? (
      <div>
        <div ref={setContainer} className="min-h-[65px]" />
        {loadError ? (
          <p className="text-xs text-danger">
            The “I'm human” check couldn't load. Disable content blockers for this site and reload.
          </p>
        ) : null}
      </div>
    ) : null,
    fetchOptions: token ? { headers: { [TURNSTILE_HEADER]: token } } : undefined,
    reset,
  };
}
