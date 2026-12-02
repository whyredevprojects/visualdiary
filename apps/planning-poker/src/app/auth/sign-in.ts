import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { safeNext } from "@workspace/accounts/client/core";
import { AuthService } from "./auth.service";
import { AuthShellComponent } from "./auth-shell";
import {
  codeDigits,
  INVALID_CODE,
  INVALID_EMAIL,
  inputValue,
  isCode,
  normaliseEmail,
  SHARED_ACCOUNT,
} from "./sign-in-fields";
import { TurnstileComponent } from "./turnstile";

/**
 * Passwordless sign-in: email → one email with a link and a 6-digit code → either signs in. The
 * same request signs in an existing account or creates a new one.
 */
@Component({
  selector: "app-sign-in",
  imports: [AuthShellComponent, TurnstileComponent, RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <app-auth-shell heading="Sign in">
      @if (sentTo(); as to) {
        <div class="wa-stack wa-gap-m">
          <div role="status" class="wa-stack wa-gap-s sent">
            <wa-icon name="envelope" variant="regular" class="sent-icon"></wa-icon>
            <h2>Check your inbox</h2>
            <p>
              We sent a link and a 6-digit code to <strong>{{ to }}</strong>. Click the link, or
              enter the code here.
            </p>
          </div>
          <form class="wa-stack wa-gap-m" novalidate (submit)="onSubmitCode($event)">
            <wa-input
              label="Code"
              name="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              required
              hint="It expires in 15 minutes."
              [value]="code()"
              (input)="onCodeInput($event)"
            ></wa-input>
            <!-- Always rendered, so screen readers announce each new error -->
            <p class="message" role="alert">{{ codeError() }}</p>
            @if (resent()) {
              <p class="message" role="status">
                A new code is on its way. Earlier codes no longer work.
              </p>
            }
            <wa-button type="submit" variant="brand" size="l" class="full" [loading]="verifying()">
              Sign in
            </wa-button>
          </form>
          <app-turnstile action="magic-link" />
          <div class="wa-cluster wa-gap-s" style="justify-content: center">
            <wa-button
              appearance="plain"
              variant="neutral"
              [loading]="resending()"
              [disabled]="resending() || !!captcha()?.blocking()"
              (click)="resend()"
            >
              Send a new code
            </wa-button>
            <wa-button appearance="plain" variant="neutral" (click)="useDifferentEmail()">
              Use a different email
            </wa-button>
          </div>
        </div>
      } @else {
        @if (joining()) {
          <p class="message">Sign in to join the team.</p>
        }
        <wa-callout variant="neutral" appearance="filled" size="s">
          <wa-icon slot="icon" name="circle-info"></wa-icon>
          {{ sharedAccount }} No password needed.
        </wa-callout>
        <form class="wa-stack wa-gap-m" novalidate (submit)="onSubmitEmail($event)">
          <wa-input
            label="Email"
            name="email"
            type="email"
            autocomplete="email"
            required
            [value]="email()"
            [hint]="emailError() ?? emailHint"
            [class.invalid]="!!emailError()"
            (input)="email.set(inputValue($event))"
          ></wa-input>
          <app-turnstile action="magic-link" />
          @if (formError()) {
            <p class="message" role="alert">{{ formError() }}</p>
          }
          <wa-button
            type="submit"
            variant="brand"
            size="l"
            class="full"
            [loading]="sending()"
            [disabled]="!!captcha()?.blocking()"
          >
            <wa-icon slot="start" name="envelope" variant="regular"></wa-icon>
            Email me a sign-in link
          </wa-button>
        </form>
      }
      <p footer>
        <a routerLink="/">Back to Planning Poker</a> · Quick rooms need no account.
      </p>
    </app-auth-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .sent {
      align-items: center;
      text-align: center;
    }
    .sent h2,
    .sent p,
    .message {
      margin: 0;
    }
    .sent-icon {
      font-size: 2.5rem;
      color: var(--wa-color-brand-fill-loud);
    }
    .message {
      font-size: var(--wa-font-size-s);
    }
    .message:empty {
      display: none;
    }
    .full {
      width: 100%;
    }
    wa-input.invalid::part(hint) {
      color: var(--wa-color-danger-on-quiet);
    }
  `,
})
export class SignInComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly sharedAccount = SHARED_ACCOUNT;
  readonly inputValue = inputValue;
  readonly emailHint = "We'll email you a sign-in link and a code.";
  /** Where to go once signed in (same-origin paths only). */
  readonly next = safeNext(this.route.snapshot.queryParamMap.get("next"));
  readonly joining = computed(() => this.next.startsWith("/join/"));

  readonly email = signal("");
  readonly emailError = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly sending = signal(false);
  /** The address the email went to: the code step is showing. */
  readonly sentTo = signal<string | null>(null);

  readonly code = signal("");
  readonly codeError = signal<string | null>(null);
  readonly verifying = signal(false);
  readonly resending = signal(false);
  readonly resent = signal(false);
  /** Auto-submit and Enter can fire in the same tick; each try costs one of 5 attempts. */
  private verifyInFlight = false;

  readonly captcha = viewChild(TurnstileComponent);

  constructor() {
    // Already signed in (e.g. a bookmarked sign-in page): go straight on
    void this.auth.ready().then((user) => {
      if (user && !this.sentTo()) void this.router.navigateByUrl(this.next, { replaceUrl: true });
    });
  }

  async onSubmitEmail(event?: Event): Promise<void> {
    event?.preventDefault();
    if (this.sending() || this.captcha()?.blocking()) return;
    const email = normaliseEmail(this.email());
    if (!email) {
      this.emailError.set(INVALID_EMAIL);
      return;
    }
    this.emailError.set(null);
    this.formError.set(null);
    this.sending.set(true);
    const failed = await this.send(email);
    this.sending.set(false);
    if (failed) {
      this.formError.set(failed);
      return;
    }
    this.email.set(email);
    this.sentTo.set(email);
  }

  onCodeInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    const digits = codeDigits(target.value ?? "");
    if (digits !== target.value) target.value = digits;
    this.code.set(digits);
    // Pasting or autofilling all six digits signs in straight away
    if (digits.length === 6) void this.verify(digits);
  }

  onSubmitCode(event?: Event): void {
    event?.preventDefault();
    void this.verify(this.code());
  }

  async verify(value: string): Promise<void> {
    const email = this.sentTo();
    if (this.verifyInFlight || !email) return;
    if (!isCode(value)) {
      this.codeError.set(INVALID_CODE);
      return;
    }
    this.verifyInFlight = true;
    this.codeError.set(null);
    this.resent.set(false);
    this.verifying.set(true);
    const failed = await this.auth.signInWithCode(email, value);
    if (failed) {
      this.verifyInFlight = false;
      this.verifying.set(false);
      this.codeError.set(failed);
      return;
    }
    await this.router.navigateByUrl(this.next, { replaceUrl: true });
  }

  async resend(): Promise<void> {
    const email = this.sentTo();
    if (this.resending() || !email) return;
    this.codeError.set(null);
    this.resent.set(false);
    this.resending.set(true);
    const failed = await this.send(email);
    this.resending.set(false);
    if (failed) {
      this.codeError.set(failed);
      return;
    }
    this.code.set("");
    this.resent.set(true);
  }

  useDifferentEmail(): void {
    this.sentTo.set(null);
    this.code.set("");
    this.codeError.set(null);
    this.resent.set(false);
  }

  private async send(email: string): Promise<string | null> {
    const captcha = this.captcha();
    const failed = await this.auth.sendSignInEmail(email, this.next, captcha?.headers());
    captcha?.reset();
    return failed;
  }
}
