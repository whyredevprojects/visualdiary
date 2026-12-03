import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { AccountMenuComponent } from "../auth/account-menu";
import { AuthService } from "../auth/auth.service";
import { normaliseRoomCode } from "../shared/team-api";
import { TeamsPanelComponent } from "../teams/teams-panel";

@Component({
  selector: "app-landing",
  imports: [FormsModule, AccountMenuComponent, TeamsPanelComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="landing">
      <nav class="top">
        @if (auth.signedIn()) {
          <app-account-menu />
        } @else if (auth.status() === "signed-out") {
          <wa-button size="s" appearance="plain" variant="brand" (click)="auth.signIn('/')">
            <wa-icon slot="start" name="users"></wa-icon>
            Sign in for teams
          </wa-button>
        }
      </nav>
      <div class="wa-stack wa-gap-xs" style="align-items: center; margin-bottom: var(--wa-space-l)">
        <h1>Planning Poker</h1>
        <p class="subtitle">Real-time estimation for agile teams</p>
      </div>

      <div class="cards">
      @if (auth.signedIn()) {
        <app-teams-panel />
      }
      <wa-card style="width: 100%">
        <div class="wa-stack wa-gap-m">
          @if (auth.signedIn()) {
            <div class="wa-stack wa-gap-3xs">
              <h2>Quick room</h2>
              <p class="hint">No sign-in needed: share the code with anyone.</p>
            </div>
          }
          <wa-input
            label="Your Name"
            placeholder="Enter your name"
            [value]="name()"
            (input)="name.set($any($event.target).value)"
            (keydown.enter)="name().trim() && createSession()"
            autofocus
          ></wa-input>

          <wa-button
            variant="brand"
            appearance="filled"
            style="width: 100%"
            [attr.disabled]="!name().trim() ? '' : null"
            (click)="createSession()"
          >
            <wa-icon slot="start" name="plus"></wa-icon>
            Create Session
          </wa-button>

          <wa-divider></wa-divider>

          <div class="wa-cluster wa-gap-s">
            <wa-input
              placeholder="Room code"
              [value]="roomCode()"
              (input)="roomCode.set($any($event.target).value)"
              (keydown.enter)="joinSession()"
              maxlength="6"
              style="flex: 1; text-transform: uppercase"
            ></wa-input>
            <wa-button
              variant="neutral"
              appearance="outlined"
              [attr.disabled]="!name().trim() || !joinCode() ? '' : null"
              (click)="joinSession()"
            >
              Join
            </wa-button>
          </div>
        </div>
      </wa-card>
      @if (auth.status() === "signed-out") {
        <wa-card style="width: 100%">
          <div class="wa-stack wa-gap-s">
            <h2>Planning with a team?</h2>
            <p class="hint">
              Sign in with your Desk Drawer account to create a team: share one invite link, and
              your team's sessions stay in one place. No more passing room codes around.
            </p>
            <wa-button variant="neutral" appearance="outlined" (click)="auth.signIn('/')">
              Sign in for teams
            </wa-button>
          </div>
        </wa-card>
      }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .landing {
      display: flex;
      flex-direction: column;
      align-items: center;
      min-height: 100vh;
      padding: var(--wa-space-m) var(--wa-space-m) var(--wa-space-2xl);
    }

    h1 {
      font-size: 2.5rem;
      font-weight: 700;
      margin: 0;
      color: var(--wa-color-brand-fill-loud);
    }

    .subtitle {
      color: var(--wa-color-neutral-on-quiet);
      margin: 0;
      font-size: 1.1rem;
    }

    .top {
      align-self: stretch;
      display: flex;
      justify-content: flex-end;
      min-height: 2.5rem;
    }

    .cards {
      width: 100%;
      max-width: 420px;
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-l);
    }

    h2 {
      margin: 0;
      font-size: var(--wa-font-size-l);
      color: var(--wa-color-text-normal);
    }

    .hint {
      margin: 0;
      font-size: var(--wa-font-size-s);
    }

    wa-card {
      --spacing: var(--wa-space-xl);
    }
  `,
})
export class LandingComponent {
  name = signal(localStorage.getItem("pp-name") ?? "");
  roomCode = signal("");
  /** The typed code once it is a complete room code (6 letters or digits), else null. */
  readonly joinCode = computed(() => normaliseRoomCode(this.roomCode()));

  private readonly router = inject(Router);
  readonly auth = inject(AuthService);

  constructor() {
    // Quick rooms use the saved display name; a signed-in visitor without one gets their account's.
    // So does someone signing in where another account was used before (whose name was cleared).
    void this.auth.ready().then((user) => {
      if (user && (this.auth.switchedUser() || !this.name().trim())) this.name.set(user.name);
    });
  }

  createSession(): void {
    this.saveName();
    const code = this.generateCode();
    this.router.navigate(["/room", code]);
  }

  joinSession(): void {
    const code = this.joinCode();
    if (!code || !this.name().trim()) return;
    this.saveName();
    this.router.navigate(["/room", code]);
  }

  private saveName(): void {
    const n = this.name().trim();
    localStorage.setItem("pp-name", n);
  }

  private generateCode(): string {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }
}
