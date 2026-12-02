import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  inject,
  signal,
} from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import {
  forgetLinkToken,
  forgetPendingSignIn,
  readPendingSignIn,
  takeLinkToken,
} from "@workspace/accounts/client/core";
import { AuthService, PRODUCT_NAME } from "./auth.service";
import { AuthShellComponent } from "./auth-shell";
import {
  codeDigits,
  INVALID_CODE,
  INVALID_EMAIL,
  inputValue,
  isCode,
  normaliseEmail,
} from "./sign-in-fields";

/**
 * Where the emailed link lands: /auth/confirm#token=…. Loading the page changes nothing (link
 * scanners open links) and strips the token from the address bar; only "Sign in" uses it.
 */
@Component({
  selector: "app-confirm",
  imports: [AuthShellComponent, RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (unexpected(); as other) {
      <app-auth-shell heading="Check the account">
        <p class="message" role="alert">
          You're now signed in as <strong>{{ other }}</strong>. If that's not your account, sign
          out.
        </p>
        <wa-button
          variant="brand"
          size="l"
          class="full"
          [loading]="signingOut()"
          (click)="signOut()"
        >
          Sign out
        </wa-button>
        <wa-button appearance="outlined" variant="neutral" (click)="finish()">
          Continue as {{ other }}
        </wa-button>
      </app-auth-shell>
    } @else {
      <app-auth-shell [heading]="heading">
        @if (showCode()) {
          <wa-callout variant="neutral" appearance="filled" size="s" role="status">
            <wa-icon slot="icon" name="envelope" variant="regular"></wa-icon>
            {{ failure() ?? "Enter the code from your sign-in email." }}
          </wa-callout>
          <form class="wa-stack wa-gap-m" novalidate (submit)="onSubmitCode($event)">
            <wa-input
              label="Email"
              name="email"
              type="email"
              autocomplete="email"
              required
              [value]="email()"
              (input)="email.set(inputValue($event))"
            ></wa-input>
            <wa-input
              label="Code"
              name="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              required
              hint="The 6-digit code from the same email."
              [value]="code()"
              (input)="code.set(codeDigits(inputValue($event)))"
            ></wa-input>
            <p class="message" role="alert">{{ codeError() }}</p>
            <wa-button type="submit" variant="brand" size="l" class="full" [loading]="busy()">
              Sign in with the code
            </wa-button>
          </form>
        } @else {
          <wa-button variant="brand" size="l" class="full" [loading]="busy()" (click)="confirm()">
            Sign in
          </wa-button>
        }
        @if (showCode()) {
          <p footer><a routerLink="/sign-in">Email me a new link</a></p>
        }
      </app-auth-shell>
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .message {
      margin: 0;
    }
    p.message[role="alert"]:empty {
      display: none;
    }
    .full {
      width: 100%;
    }
  `,
})
export class ConfirmComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly heading = `Sign in to ${PRODUCT_NAME}`;
  readonly inputValue = inputValue;
  readonly codeDigits = codeDigits;

  /** Read once: strips the fragment from the address bar and makes no request. */
  private readonly token = takeLinkToken();
  /** What this browser's sign-in page remembered (address, destination), if anything. */
  private readonly pending = readPendingSignIn();
  private readonly after = this.pending?.next ?? "/";

  readonly busy = signal(false);
  readonly failure = signal<string | null>(null);
  /** The link signed in an account other than the one this browser asked for (login CSRF). */
  readonly unexpected = signal<string | null>(null);
  readonly signingOut = signal(false);
  readonly showCode = signal(!this.token);

  readonly email = signal(this.pending?.email ?? "");
  readonly code = signal("");
  readonly codeError = signal<string | null>(null);
  private inFlight = false;

  async confirm(): Promise<void> {
    if (!this.token || this.inFlight) return;
    this.inFlight = true;
    this.busy.set(true);
    const result = await this.auth.confirmLink(this.token);
    forgetLinkToken();
    if (result.ok) {
      if (this.pending && result.email && result.email !== this.pending.email) {
        forgetPendingSignIn();
        this.busy.set(false);
        this.unexpected.set(result.email);
        return;
      }
      await this.finish();
      return;
    }
    this.inFlight = false;
    this.busy.set(false);
    this.failure.set(result.message);
    this.showCode.set(true);
  }

  async onSubmitCode(event?: Event): Promise<void> {
    event?.preventDefault();
    if (this.inFlight) return;
    const email = normaliseEmail(this.email());
    if (!email) {
      this.codeError.set(INVALID_EMAIL);
      return;
    }
    const code = codeDigits(this.code());
    if (!isCode(code)) {
      this.codeError.set(INVALID_CODE);
      return;
    }
    this.codeError.set(null);
    this.inFlight = true;
    this.busy.set(true);
    const failed = await this.auth.signInWithCode(email, code);
    if (failed) {
      this.inFlight = false;
      this.busy.set(false);
      this.codeError.set(failed);
      return;
    }
    await this.finish();
  }

  async finish(): Promise<void> {
    forgetPendingSignIn();
    await this.router.navigateByUrl(this.after, { replaceUrl: true });
  }

  async signOut(): Promise<void> {
    this.signingOut.set(true);
    await this.auth.signOut();
    this.signingOut.set(false);
    await this.router.navigateByUrl("/sign-in", { replaceUrl: true });
  }
}
