import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { TeamApiService } from "../services/team-api.service";

/**
 * Cloudflare Turnstile ("I'm human" check) for the form that sends sign-in email, as in the other
 * products. With no site key configured (`GET /api/config`), it renders nothing and never blocks.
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
      scriptPromise = undefined; // allow a retry on the next render
      reject(new Error("Turnstile failed to load"));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

/** The header `accountsRoutes()` reads the Turnstile token from. */
export const TURNSTILE_HEADER = "X-Turnstile-Token";

@Component({
  selector: "app-turnstile",
  template: `
    @if (configFailed()) {
      <p class="note">
        Couldn't load the sign-in check.
        <button type="button" class="link" (click)="loadConfig()">Try again</button>
      </p>
    } @else if (required()) {
      <div #box class="box"></div>
      @if (loadFailed()) {
        <p class="note">
          The “I'm human” check couldn't load. Disable content blockers for this site and reload.
        </p>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .box {
      min-height: 65px;
    }
    .note {
      margin: 0;
      font-size: var(--wa-font-size-s);
    }
    .link {
      background: none;
      border: none;
      padding: 0;
      font: inherit;
      color: var(--wa-color-brand-on-quiet);
      text-decoration: underline;
      cursor: pointer;
    }
  `,
})
export class TurnstileComponent {
  private readonly api = inject(TeamApiService);

  /** Turnstile's action name (analytics only), e.g. "magic-link". */
  readonly action = input.required<string>();

  /** undefined while the config loads, null when Turnstile is off. */
  readonly siteKey = signal<string | null | undefined>(undefined);
  readonly configFailed = signal(false);
  readonly loadFailed = signal(false);
  readonly token = signal<string | null>(null);
  /** Until the config says otherwise, assume the check is needed. */
  readonly required = computed(() => this.siteKey() !== null);
  /** True while the form must not be submitted yet. */
  readonly blocking = computed(() => this.configFailed() || (this.required() && !this.token()));

  private readonly box = viewChild<ElementRef<HTMLDivElement>>("box");
  private readonly generation = signal(0);

  constructor() {
    void this.loadConfig();
    effect((onCleanup) => {
      const siteKey = this.siteKey();
      const element = this.box()?.nativeElement;
      const action = this.action();
      this.generation();
      untracked(() => this.token.set(null));
      if (!siteKey || !element) return;
      let cancelled = false;
      let widgetId: string | undefined;
      loadTurnstile()
        .then((turnstile) => {
          if (cancelled) return;
          this.loadFailed.set(false);
          widgetId = turnstile.render(element, {
            sitekey: siteKey,
            action,
            size: "flexible",
            callback: (t: string) => this.token.set(t),
            "expired-callback": () => this.token.set(null),
            "error-callback": () => this.token.set(null),
          });
        })
        .catch(() => {
          if (!cancelled) this.loadFailed.set(true);
        });
      onCleanup(() => {
        cancelled = true;
        if (widgetId) window.turnstile?.remove(widgetId);
      });
    });
  }

  async loadConfig(): Promise<void> {
    this.configFailed.set(false);
    try {
      const config = await this.api.config();
      this.siteKey.set(config.turnstileSiteKey);
    } catch {
      this.configFailed.set(true);
    }
  }

  /** Headers for the sign-in request (the token, when there is one). */
  headers(): Record<string, string> | undefined {
    const token = this.token();
    return token ? { [TURNSTILE_HEADER]: token } : undefined;
  }

  /** Tokens are single-use: call after every submission. */
  reset(): void {
    this.token.set(null);
    this.generation.update((g) => g + 1);
  }
}
