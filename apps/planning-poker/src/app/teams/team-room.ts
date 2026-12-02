import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  effect,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
} from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { AuthService } from "../auth/auth.service";
import { RoomViewComponent } from "../room/room-view";
import { RoomService } from "../services/room.service";
import { errorMessage, isNotFound, TeamApiService } from "../services/team-api.service";
import { formatDateTime } from "../shared/format";
import type { TeamSessionDetailDto } from "../shared/team-api";

/** What the page shows instead of (or before) the room. */
export type TeamRoomState = "loading" | "open" | "closed" | "removed" | "not-found" | "error";

/** Failed connection attempts after which the page asks the API why (closed? no access?). */
export const RECHECK_AFTER_FAILURES = 2;

/**
 * A team session's room, /team/{teamId}/session/{sessionId}: the same room as a quick code room,
 * with the account's name (no name prompt). Ends when the session is closed or the user leaves
 * or is removed from the team; the server closes the socket and this page says why.
 */
@Component({
  selector: "app-team-room",
  imports: [RoomViewComponent, RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <nav class="top">
      <a [routerLink]="['/team', teamId]" class="back">
        <wa-icon name="arrow-left"></wa-icon>
        {{ detail()?.team?.name ?? "Back to the team" }}
      </a>
      @if (state() === "open") {
        <wa-button
          size="s"
          appearance="outlined"
          variant="neutral"
          [loading]="busy()"
          (click)="closeSession()"
        >
          <wa-icon slot="start" name="door-closed"></wa-icon>
          Close session
        </wa-button>
      }
    </nav>

    @if (actionError(); as message) {
      <p class="notice error" role="alert">{{ message }}</p>
    }

    @switch (state()) {
      @case ("open") {
        <app-room-view
          [heading]="detail()?.team?.name ?? 'Planning Poker'"
          [sessionLabel]="detail()?.session?.name ?? null"
        />
      }
      @case ("loading") {
        <div class="notice"><wa-spinner aria-label="Loading the session"></wa-spinner></div>
      }
      @default {
        <div class="notice">
          <wa-card>
            <div class="wa-stack wa-gap-m">
              <h1>{{ title() }}</h1>
              @if (state() === "closed") {
                <p>
                  “{{ detail()?.session?.name }}” was closed{{ closedBy() }}. Anyone in the team
                  can reopen it.
                </p>
              } @else if (state() === "removed") {
                <p>You're no longer a member of this team, so you can't join its sessions.</p>
              } @else if (state() === "not-found") {
                <p>This session doesn't exist, or you're not a member of its team.</p>
              } @else {
                <p role="alert">{{ loadError() }}</p>
              }
              <div class="wa-cluster wa-gap-s">
                @if (state() === "closed") {
                  <wa-button variant="brand" [loading]="busy()" (click)="reopen()">
                    Reopen session
                  </wa-button>
                }
                @if (state() === "error") {
                  <wa-button variant="brand" (click)="load()">Try again</wa-button>
                }
                @if (state() === "removed" || state() === "not-found") {
                  <wa-button variant="neutral" appearance="outlined" routerLink="/">
                    Your teams
                  </wa-button>
                } @else {
                  <wa-button
                    variant="neutral"
                    appearance="outlined"
                    [routerLink]="['/team', teamId]"
                  >
                    Back to {{ detail()?.team?.name ?? "the team" }}
                  </wa-button>
                }
              </div>
            </div>
          </wa-card>
        </div>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .top {
      max-width: 720px;
      margin: 0 auto;
      padding: var(--wa-space-m) var(--wa-space-xl) 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--wa-space-s);
    }
    .back {
      display: inline-flex;
      align-items: center;
      gap: var(--wa-space-2xs);
      color: var(--wa-color-brand-on-quiet);
      text-decoration: none;
    }
    .notice {
      max-width: 480px;
      margin: var(--wa-space-2xl) auto;
      padding: 0 var(--wa-space-m);
      text-align: center;
    }
    .error {
      color: var(--wa-color-danger-on-quiet);
    }
    h1 {
      margin: 0;
      font-size: var(--wa-font-size-xl);
    }
    p {
      margin: 0;
    }
    .wa-cluster {
      justify-content: center;
    }
  `,
})
export class TeamRoomComponent implements OnInit, OnDestroy {
  readonly room = inject(RoomService);
  private readonly api = inject(TeamApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly teamId = this.route.snapshot.paramMap.get("teamId") ?? "";
  readonly sessionId = this.route.snapshot.paramMap.get("sessionId") ?? "";

  readonly detail = signal<TeamSessionDetailDto | null>(null);
  readonly state = signal<TeamRoomState>("loading");
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly busy = signal(false);
  private checking = false;

  readonly title = computed(() => {
    switch (this.state()) {
      case "closed":
        return "This session was closed";
      case "removed":
        return "You left this team";
      case "not-found":
        return "Session not found";
      default:
        return "Couldn't open the session";
    }
  });

  readonly closedBy = computed(() => {
    const s = this.detail()?.session;
    if (!s?.closedAt) return "";
    const who = s.closedByName ? ` by ${s.closedByName}` : "";
    return `${who} on ${formatDateTime(s.closedAt)}`;
  });

  constructor() {
    // The server ended the connection for good (close codes)
    effect(() => {
      const end = this.room.ended();
      if (!end) return;
      untracked(() => {
        if (end === "closed") void this.check();
        else if (end === "removed") this.leaveRoom("removed");
        else void this.onUnauthorized();
      });
    });
    // The Worker refused the upgrade (only visible as failed attempts): ask the API why
    effect(() => {
      const failures = this.room.failedAttempts();
      if (failures > 0 && failures % RECHECK_AFTER_FAILURES === 0)
        untracked(() => void this.check());
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  ngOnDestroy(): void {
    this.room.disconnect();
  }

  /** Loads the session; connects to its room when it's open. */
  async load(): Promise<void> {
    this.state.set("loading");
    this.loadError.set(null);
    try {
      const detail = await this.api.session(this.teamId, this.sessionId);
      this.detail.set(detail);
      if (detail.session.closedAt === null) this.enterRoom(detail);
      else this.leaveRoom("closed");
    } catch (err) {
      this.onLoadFailed(err);
    }
  }

  async closeSession(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      // The server disconnects everyone (us included) with "session closed"
      this.detail.set(await this.api.closeSession(this.teamId, this.sessionId));
      this.leaveRoom("closed");
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  async reopen(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const detail = await this.api.reopenSession(this.teamId, this.sessionId);
      this.detail.set(detail);
      this.enterRoom(detail);
    } catch (err) {
      if (isNotFound(err)) this.onLoadFailed(err);
      else this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Asks the API whether the session is still open to us, after the room refused or ended. */
  private async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const detail = await this.api.session(this.teamId, this.sessionId);
      this.detail.set(detail);
      if (detail.session.closedAt !== null) this.leaveRoom("closed");
      else if (this.room.ended()) this.enterRoom(detail); // reopened in the meantime
    } catch (err) {
      if (isNotFound(err)) this.leaveRoom("not-found");
      else if (this.auth.status() === "signed-out") await this.toSignIn();
      // The server said "closed" but we couldn't ask for details: believe it
      else if (this.room.ended() === "closed") this.leaveRoom("closed");
      // Anything else (offline…): the provider keeps retrying
    } finally {
      this.checking = false;
    }
  }

  private async onUnauthorized(): Promise<void> {
    this.room.disconnect();
    const user = await this.auth.refresh();
    if (user) void this.load();
    else await this.toSignIn();
  }

  private enterRoom(detail: TeamSessionDetailDto): void {
    const name = this.auth.user()?.name ?? "Teammate";
    this.state.set("open");
    this.room.connectTo(detail.session.roomName, name);
  }

  private leaveRoom(state: Exclude<TeamRoomState, "open" | "loading">): void {
    this.room.disconnect();
    this.state.set(state);
  }

  private onLoadFailed(err: unknown): void {
    if (isNotFound(err)) {
      this.leaveRoom("not-found");
    } else if (this.auth.status() === "signed-out") {
      this.room.disconnect();
      void this.toSignIn();
    } else {
      this.loadError.set(errorMessage(err));
      this.leaveRoom("error");
    }
  }

  private toSignIn(): Promise<boolean> {
    return this.router.navigate(["/sign-in"], {
      queryParams: { next: this.router.url },
      replaceUrl: true,
    });
  }
}
