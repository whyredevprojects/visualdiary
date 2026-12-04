import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  DestroyRef,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
} from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { AuthService } from "../auth/auth.service";
import { LobbyService, type LobbySession } from "../services/lobby.service";
import { ApiError, errorMessage, isNotFound, TeamApiService } from "../services/team-api.service";
import { formatDateTime, plural } from "../shared/format";
import { inputValue } from "../shared/input-value";
import {
  canManage,
  LIMITS,
  ROOM_ERROR_CODES,
  type SessionPageDto,
  type TeamKindsDto,
  type TeamRoomDetailDto,
  type TeamRoomDto,
  type TeamSessionDto,
} from "../shared/team-api";
import { ConfirmDialogComponent, type PendingConfirm } from "./confirm-dialog";
import { NameDialogComponent } from "./name-dialog";
import { archiveConfirm, deleteConfirm, nameError } from "./room-actions";
import {
  copyText,
  defaultSessionName,
  initials,
  KINDS_REFRESH_MS,
  REFRESH_MS,
  roomUrl,
  sessionSummary,
} from "./room-format";
import { type RoomAction, RoomMenuComponent } from "./room-menu";
import {
  focusSessionHeading,
  type SessionTrouble,
  TeamSessionViewComponent,
} from "./team-session-view";

/** What the room page shows. */
export type RoomPageView =
  | "loading"
  | "lobby"
  | "joining"
  | "session"
  | "archived"
  | "not-found"
  | "removed"
  | "error";

type Failure = "not-found" | "removed" | "error";

/** How long "Dana started Sprint 42 refinement. Joining…" shows before the table takes over. */
export const JOIN_MS = 1_200;
/**
 * After Start / End / Resume, how long to wait for the lobby to confirm the change before the
 * page applies the API's answer itself (a lobby that missed the news).
 */
export const CONFIRM_MS = 2_500;
/** Presence shows at most this many people; beyond it, the first ones and "+N more". */
export const PRESENCE_MAX = 12;
const NOTICE_MS = 4_000;

/** A REST session in the lobby's shape. */
const asLobbySession = (s: TeamSessionDto): LobbySession => ({
  id: s.id,
  name: s.name,
  channel: s.channel,
  startedBy: s.createdBy,
  startedByName: s.createdByName,
  startedAt: s.createdAt,
});

/**
 * Merges a fresh first page of history into what's shown, keeping pages already loaded with
 * "Show more" (sessions older than the fresh page's last one).
 */
export function mergeHistory(
  shown: TeamSessionDto[],
  shownNext: number | null,
  first: SessionPageDto,
): { sessions: TeamSessionDto[]; nextBefore: number | null } {
  const last = first.sessions.at(-1);
  if (first.nextBefore === null || !last || shown.length <= first.sessions.length) {
    return { sessions: first.sessions, nextBefore: first.nextBefore };
  }
  const ids = new Set(first.sessions.map((s) => s.id));
  const older = shown.filter((s) => !ids.has(s.id) && (s.closedAt ?? 0) <= (last.closedAt ?? 0));
  return { sessions: [...first.sessions, ...older], nextBefore: shownNext };
}

/**
 * A team room, /team/{teamId}/room/{roomId}: one URL, two states. The lobby (who's here, Start,
 * history) while no session is live; the session (the poker table) while one is. The room's
 * state comes from its lobby socket (LobbyService), with the REST detail as first paint and as
 * fallback (30-second poll, and on reconnect); whichever spoke last wins. Archived rooms show
 * their history only.
 */
@Component({
  selector: "app-team-room-page",
  imports: [
    RouterLink,
    TeamSessionViewComponent,
    ConfirmDialogComponent,
    NameDialogComponent,
    RoomMenuComponent,
  ],
  providers: [LobbyService],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <p class="visually-hidden" role="status" aria-live="polite">{{ announcement() }}</p>

    @switch (view()) {
      @case ("loading") {
        <div class="notice-page"><wa-spinner aria-label="Loading the room"></wa-spinner></div>
      }

      @case ("session") {
        <nav class="top session-top">
          <a [routerLink]="['/team', teamId]" class="back">
            <wa-icon name="arrow-left"></wa-icon>
            {{ teamName() }}
          </a>
          <wa-button
            size="s"
            appearance="outlined"
            variant="neutral"
            [loading]="busy() === 'end'"
            (click)="confirmEnd()"
          >
            <wa-icon slot="start" name="stop"></wa-icon>
            End session
          </wa-button>
        </nav>
        @if (actionError(); as message) {
          <p class="session-error" role="alert">{{ message }}</p>
        }
        @if (shownSession(); as s) {
          <app-team-session-view
            [channel]="s.channel"
            [heading]="roomName()"
            [sessionLabel]="s.name"
            [kindList]="teamKinds()"
            (trouble)="onSessionTrouble($event)"
          />
        }
      }

      @case ("not-found") {
        <div class="notice-page">
          <wa-card>
            <div class="wa-stack wa-gap-m">
              <h1 class="notice-title">Room not found</h1>
              <p>This room doesn't exist, or you're not a member of its team.</p>
              <div class="wa-cluster wa-gap-s center">
                <wa-button variant="neutral" appearance="outlined" routerLink="/">
                  Your teams
                </wa-button>
              </div>
            </div>
          </wa-card>
        </div>
      }

      @case ("removed") {
        <div class="notice-page">
          <wa-card>
            <div class="wa-stack wa-gap-m">
              <h1 class="notice-title">You left this team</h1>
              <p>You're no longer a member of this team, so you can't join its rooms.</p>
              <div class="wa-cluster wa-gap-s center">
                <wa-button variant="neutral" appearance="outlined" routerLink="/">
                  Your teams
                </wa-button>
              </div>
            </div>
          </wa-card>
        </div>
      }

      @case ("error") {
        <div class="notice-page">
          <wa-card>
            <div class="wa-stack wa-gap-m">
              <h1 class="notice-title">Couldn't open the room</h1>
              <p role="alert">{{ loadError() }}</p>
              <div class="wa-cluster wa-gap-s center">
                <wa-button variant="brand" (click)="load()">Try again</wa-button>
                <wa-button variant="neutral" appearance="outlined" [routerLink]="['/team', teamId]">
                  Back to the team
                </wa-button>
              </div>
            </div>
          </wa-card>
        </div>
      }

      @default {
        <!-- lobby, joining, archived -->
        <div class="page wa-stack wa-gap-xl">
          <nav class="top">
            <a [routerLink]="['/team', teamId]" class="back">
              <wa-icon name="arrow-left"></wa-icon>
              {{ teamName() }}
            </a>
            <div class="wa-cluster wa-gap-xs">
              <wa-button
                id="copy-room-link"
                size="s"
                appearance="outlined"
                variant="neutral"
                (click)="copyLink()"
              >
                @if (copied()) {
                  <wa-icon slot="start" name="check"></wa-icon>
                  Copied
                } @else {
                  <wa-icon slot="start" name="link"></wa-icon>
                  Copy link
                }
              </wa-button>
              <wa-tooltip for="copy-room-link">This link always opens this room.</wa-tooltip>
              @if (detail(); as d) {
                <app-room-menu
                  [room]="d.room"
                  [canManage]="canManage()"
                  (action)="onRoomAction($event)"
                />
              }
            </div>
          </nav>

          <header class="room-head">
            <h1 class="room-title" [title]="roomName()">{{ roomName() }}</h1>
            @if (view() === "archived") {
              <wa-badge variant="neutral" appearance="outlined">Archived</wa-badge>
            } @else {
              <p class="subtitle">Waiting for a session to start</p>
            }
          </header>

          @if (actionError(); as message) {
            <wa-callout variant="danger" role="alert">
              <wa-icon slot="icon" name="circle-exclamation"></wa-icon>
              {{ message }}
            </wa-callout>
          }
          @if (notice()) {
            <p class="notice-line" role="status">{{ notice() }}</p>
          }

          @if (view() === "archived") {
            <div class="archived-line wa-stack wa-gap-s">
              <p>This room is archived. Its history is kept.</p>
              @if (canManage()) {
                <div>
                  <wa-button
                    variant="brand"
                    appearance="outlined"
                    [loading]="busy() === 'unarchive'"
                    (click)="setArchived(false)"
                  >
                    <wa-icon slot="start" name="box-open"></wa-icon>
                    Unarchive
                  </wa-button>
                </div>
              }
            </div>
          } @else {
            <section class="presence" aria-label="Who's here">
              @if (people(); as p) {
                <ul class="avatars">
                  @for (person of p.entries; track person.userId) {
                    <li [class.you]="person.you">
                      <wa-avatar [attr.initials]="initials(person.name)" [attr.label]="person.name"></wa-avatar>
                      <span class="person-name" [title]="person.name">
                        {{ person.you ? "You" : person.name }}
                      </span>
                    </li>
                  }
                  @if (p.more > 0) {
                    <li class="more">+{{ p.more }} more</li>
                  }
                </ul>
                <p class="count">{{ p.line }}</p>
              } @else {
                <p class="count" aria-label="Unknown">—</p>
              }
              @if (reconnecting()) {
                <p class="quiet">Reconnecting… you may join a few seconds late.</p>
              }
            </section>

            @if (endedLine(); as ended) {
              <div class="ended-line" role="status">
                <wa-icon name="flag-checkered"></wa-icon>
                <span>
                  <strong>{{ ended.name }}</strong>
                  {{ ended.how }} It's in the history below.
                </span>
                <wa-button
                  size="s"
                  appearance="plain"
                  variant="neutral"
                  (click)="dismissEnded(ended.id)"
                >
                  <wa-icon name="xmark" label="Dismiss"></wa-icon>
                </wa-button>
              </div>
            }

            <div class="stage">
              @if (joining(); as s) {
                <div class="joining" aria-hidden="true">
                  <wa-spinner></wa-spinner>
                  <p>
                    <strong>{{ s.startedByName ?? "Someone" }} started {{ s.name }}.</strong>
                    Joining…
                  </p>
                </div>
              } @else {
                <wa-card class="start-card">
                  <form class="wa-stack wa-gap-m" novalidate (submit)="start($event)">
                    <wa-input
                      label="Session name (optional)"
                      [attr.maxlength]="maxSessionName"
                      [value]="sessionNameValue()"
                      (input)="sessionName.set(inputValue($event))"
                      (focus)="selectAll($event)"
                    ></wa-input>
                    <wa-button type="submit" variant="brand" size="l" [loading]="busy() === 'start'">
                      <wa-icon slot="start" name="play"></wa-icon>
                      Start session
                    </wa-button>
                    <p class="quiet center-text">Everyone in the room joins when you start.</p>
                  </form>
                </wa-card>
              }
            </div>
          }

          <section class="wa-stack wa-gap-s" aria-labelledby="history-heading">
            <h2 id="history-heading">History</h2>
            @if (history().length > 0) {
              <ul class="history">
                @for (s of history(); track s.id) {
                  <li
                    [attr.id]="'session-' + s.id"
                    [class.highlight]="s.id === highlightId"
                  >
                    <div class="wa-stack wa-gap-3xs info">
                      <span class="session-name" [title]="s.name">{{ s.name }}</span>
                      <span class="quiet">{{ summary(s) }}</span>
                    </div>
                    @if (view() !== "archived") {
                      <wa-button
                        [attr.id]="'resume-' + s.id"
                        size="s"
                        appearance="outlined"
                        variant="neutral"
                        [disabled]="resumeBlocked()"
                        [loading]="busy() === 'resume:' + s.id"
                        (click)="resume(s)"
                      >
                        <wa-icon slot="start" name="rotate-left"></wa-icon>
                        Resume
                      </wa-button>
                      @if (resumeBlocked()) {
                        <wa-tooltip [attr.for]="'resume-' + s.id">End the live session first</wa-tooltip>
                      }
                    }
                  </li>
                }
              </ul>
              @if (nextBefore() !== null) {
                <div class="more-row">
                  <wa-button
                    appearance="plain"
                    variant="brand"
                    [loading]="busy() === 'more'"
                    (click)="showMore()"
                  >
                    Show more
                  </wa-button>
                </div>
              }
            } @else {
              <p class="quiet">No sessions yet. Ended sessions are listed here.</p>
            }
          </section>
        </div>
      }
    }

    <app-confirm-dialog
      [confirm]="pending()"
      (accepted)="runPending()"
      (cancelled)="pending.set(null)"
    />

    <app-name-dialog
      [open]="renaming()"
      label="Rename room"
      fieldLabel="Room name"
      placeholder="e.g. Checkout, or Priya's backlog"
      [value]="roomName()"
      [maxlength]="maxRoomName"
      [busy]="busy() === 'rename'"
      [error]="renameError()"
      (submitted)="rename($event)"
      (closed)="renaming.set(false)"
    />
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .page {
      max-width: 720px;
      margin: 0 auto;
      padding: var(--wa-space-xl) var(--wa-space-m) var(--wa-space-3xl);
    }
    .top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--wa-space-s);
    }
    .session-top {
      max-width: 720px;
      margin: 0 auto;
      padding: var(--wa-space-m) var(--wa-space-xl) 0;
    }
    .session-error {
      max-width: 720px;
      margin: var(--wa-space-s) auto 0;
      padding: 0 var(--wa-space-xl);
      color: var(--wa-color-danger-on-quiet);
    }
    .back {
      display: inline-flex;
      align-items: center;
      gap: var(--wa-space-2xs);
      min-width: 0;
      color: var(--wa-color-brand-on-quiet);
      text-decoration: none;
    }
    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    p {
      margin: 0;
    }
    h2 {
      margin: 0;
      font-size: var(--wa-font-size-l);
      color: var(--wa-color-text-normal);
    }
    .quiet {
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-text-quiet);
    }
    .center-text {
      text-align: center;
    }

    .room-head {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--wa-space-xs);
      text-align: center;
    }
    .room-title {
      margin: 0;
      max-width: 100%;
      font-size: 2.25rem;
      color: var(--wa-color-brand-fill-loud);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .subtitle {
      color: var(--wa-color-text-quiet);
    }
    .notice-line {
      text-align: center;
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-success-on-quiet);
    }
    .archived-line {
      align-items: center;
      text-align: center;
      color: var(--wa-color-text-quiet);
    }

    .presence {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--wa-space-s);
    }
    .avatars {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: var(--wa-space-s) var(--wa-space-l);
    }
    .avatars li {
      display: inline-flex;
      align-items: center;
      gap: var(--wa-space-xs);
      max-width: 12rem;
    }
    wa-avatar {
      --size: 2.25rem;
      flex-shrink: 0;
    }
    .avatars li.you wa-avatar {
      --background-color: var(--wa-color-brand-fill-quiet);
      --text-color: var(--wa-color-brand-on-quiet);
    }
    .person-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .more {
      color: var(--wa-color-text-quiet);
    }
    .count {
      font-weight: 600;
      color: var(--wa-color-text-normal);
    }

    .ended-line {
      display: flex;
      align-items: center;
      gap: var(--wa-space-s);
      max-width: 480px;
      width: 100%;
      margin: 0 auto;
      padding: var(--wa-space-xs) var(--wa-space-xs) var(--wa-space-xs) var(--wa-space-m);
      border-radius: var(--wa-border-radius-m);
      background: var(--wa-color-neutral-fill-quiet);
      font-size: var(--wa-font-size-s);
    }
    .ended-line span {
      flex: 1;
    }

    .stage {
      display: flex;
      justify-content: center;
      min-height: 13rem;
    }
    .start-card {
      width: 100%;
      max-width: 480px;
      --spacing: var(--wa-space-xl);
    }
    .joining {
      align-self: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--wa-space-m);
      text-align: center;
      font-size: var(--wa-font-size-l);
      animation: fade-in 300ms ease-out;
    }
    .joining wa-spinner {
      font-size: 2rem;
    }
    @keyframes fade-in {
      from {
        opacity: 0;
        transform: translateY(4px);
      }
      to {
        opacity: 1;
        transform: none;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .joining {
        animation: none;
      }
    }

    .history {
      list-style: none;
      margin: 0;
      padding: 0;
      border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
      border-radius: var(--wa-border-radius-l);
      overflow: hidden;
    }
    .history li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--wa-space-m);
      padding: var(--wa-space-s) var(--wa-space-m) var(--wa-space-s) var(--wa-space-l);
      transition: background-color 600ms ease;
    }
    .history li + li {
      border-top: var(--wa-border-width-s) solid var(--wa-color-surface-border);
    }
    .history li.highlight {
      background: var(--wa-color-brand-fill-quiet);
    }
    .info {
      min-width: 0;
    }
    .session-name {
      font-weight: 600;
      color: var(--wa-color-text-normal);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .more-row {
      display: flex;
      justify-content: center;
    }

    .notice-page {
      max-width: 480px;
      margin: var(--wa-space-2xl) auto;
      padding: 0 var(--wa-space-m);
      text-align: center;
    }
    .notice-title {
      margin: 0;
      font-size: var(--wa-font-size-xl);
    }
    .center {
      justify-content: center;
    }
  `,
})
export class TeamRoomPageComponent implements OnInit {
  readonly lobby = inject(LobbyService);
  private readonly api = inject(TeamApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly inputValue = inputValue;
  readonly initials = initials;
  readonly maxSessionName = LIMITS.sessionNameMax;
  readonly maxRoomName = LIMITS.roomNameMax;

  readonly teamId = this.route.snapshot.paramMap.get("teamId") ?? "";
  readonly roomId = this.route.snapshot.paramMap.get("roomId") ?? "";
  /** What the team's room picker offers (section 6 of custom-kinds-ux.md); null until loaded. */
  readonly teamKinds = signal<TeamKindsDto | null>(null);
  private kindsLoadedAt = 0;
  /** `?session=` from the old session links: that history row is scrolled to and highlighted. */
  readonly highlightId = this.route.snapshot.queryParamMap.get("session");

  readonly detail = signal<TeamRoomDetailDto | null>(null);
  /** When the request behind `detail` started (epoch ms). */
  readonly restAt = signal(0);
  /** When the lobby last sent a state (epoch ms). */
  readonly lobbyAt = signal(0);
  readonly failure = signal<Failure | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly notice = signal("");
  readonly announcement = signal("");
  readonly copied = signal(false);
  /** Which action is running ("start", "end", "resume:{id}", …), for its button's spinner. */
  readonly busy = signal<string | null>(null);
  readonly pending = signal<PendingConfirm | null>(null);
  readonly renaming = signal(false);
  readonly renameError = signal<string | null>(null);

  readonly history = signal<TeamSessionDto[]>([]);
  readonly nextBefore = signal<number | null>(null);

  /** The Start card's name as typed; null until the person types (then the default shows). */
  readonly sessionName = signal<string | null>(null);

  /** The session the table shows (null: lobby). */
  readonly shownSession = signal<LobbySession | null>(null);
  /** The session being joined during the transition. */
  readonly joining = signal<LobbySession | null>(null);
  /** A session whose channel said it ended, hidden until a source stops reporting it live. */
  readonly endedHere = signal<string | null>(null);
  /** The session this page last saw end, for the "… ended" line. */
  private readonly seenEnded = signal<string | null>(null);
  private readonly dismissedEnded = signal<string | null>(null);

  /** Owner or admin: archives, unarchives and deletes the room. */
  readonly canManage = computed(() => canManage(this.detail()?.role ?? "member"));
  readonly teamName = computed(() => this.detail()?.team.name ?? "Back to the team");

  /** True when the lobby's state is the latest word (it spoke after the last REST request began). */
  private readonly lobbyWins = computed(
    () => this.lobby.state() !== null && this.lobbyAt() >= this.restAt(),
  );

  readonly roomName = computed(() => {
    const state = this.lobby.state();
    if (state && this.lobbyWins()) return state.room.name;
    return this.detail()?.room.name ?? "";
  });

  /** The live session as the latest source says, before `endedHere`. */
  private readonly reportedSession = computed<LobbySession | null>(() => {
    const state = this.lobby.state();
    if (state && this.lobbyWins()) return state.session;
    const live = this.detail()?.room.liveSession;
    return live ? asLobbySession(live) : null;
  });

  /** The session everyone in the room should be in, or null (lobby). */
  readonly liveSession = computed(() => {
    const s = this.reportedSession();
    return s && s.id === this.endedHere() ? null : s;
  });

  readonly view = computed<RoomPageView>(() => {
    const failure = this.failure();
    if (failure) return failure;
    const d = this.detail();
    if (!d) return "loading";
    if (d.room.archivedAt !== null) return "archived";
    if (this.joining()) return "joining";
    if (this.shownSession()) return "session";
    return "lobby";
  });

  readonly reconnecting = computed(
    () => this.lobby.status() === "reconnecting" && this.lobby.ended() === null,
  );

  /** Who's in the room (null while the lobby can't say). You last, labelled "You". */
  readonly people = computed(() => {
    const state = this.lobby.state();
    if (!state || this.lobby.status() !== "open") return null;
    const me = this.auth.user()?.id;
    const others = state.present.filter((p) => p.userId !== me).map((p) => ({ ...p, you: false }));
    const mine = state.present.find((p) => p.userId === me);
    const count = Math.max(state.presentCount, state.present.length);
    const limit = count > PRESENCE_MAX ? PRESENCE_MAX - 1 : PRESENCE_MAX;
    const keep = mine ? limit - 1 : limit;
    const entries = [...others.slice(0, keep), ...(mine ? [{ ...mine, you: true }] : [])];
    const line =
      count <= 1 && mine
        ? "You're the first one here."
        : `${plural(count, "person", "people")} here`;
    return { entries, more: Math.max(0, count - entries.length), count, line };
  });

  readonly sessionNameValue = computed(
    () => this.sessionName() ?? defaultSessionName(this.roomName()),
  );

  /** Resume waits while a session is live (the button is disabled with a tooltip). */
  readonly resumeBlocked = computed(() => this.liveSession() !== null || this.joining() !== null);

  /**
   * "Sprint 42 refinement ended by Dana." above the Start card, until dismissed. Only for a
   * session this page saw end (the lobby's `lastEnded` is filled whenever no session is live,
   * even days later): the lobby's details when it has them, else the history row's.
   */
  readonly endedLine = computed(() => {
    const id = this.seenEnded();
    if (!id || id === this.dismissedEnded() || id === this.liveSession()?.id) return null;
    const fromLobby = this.lobby.state()?.lastEnded;
    let ended = fromLobby?.id === id ? fromLobby : null;
    if (!ended) {
      const s = this.history().find((h) => h.id === id);
      if (!s) return null;
      ended = { id: s.id, name: s.name, endedByName: s.closedByName, auto: s.closedBy === null };
    }
    const how = ended.auto
      ? "ended automatically."
      : ended.endedByName
        ? `ended by ${ended.endedByName}.`
        : "ended.";
    return { id: ended.id, name: ended.name, how };
  });

  private initialized = false;
  private joinTimer: ReturnType<typeof setTimeout> | undefined;
  private confirmTimer: ReturnType<typeof setTimeout> | undefined;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;
  private savedTitle: string | null = null;
  private highlighted = false;

  constructor() {
    // Stamp each lobby state, so a REST answer only wins when it is newer
    effect(() => {
      if (this.lobby.state()) untracked(() => this.lobbyAt.set(Date.now()));
    });
    // A session the channel ended stays hidden only until a source stops reporting it live
    effect(() => {
      const reported = this.reportedSession()?.id ?? null;
      untracked(() => {
        if (this.endedHere() !== null && reported !== this.endedHere()) this.endedHere.set(null);
      });
    });
    // The state machine: follow the live session
    effect(() => {
      const live = this.liveSession();
      const d = this.detail();
      const failed = this.failure() !== null;
      untracked(() => this.follow(live, d, failed));
    });
    // The lobby let us go for good
    effect(() => {
      const end = this.lobby.ended();
      if (!end) return;
      untracked(() => {
        if (end === "removed") this.fail("removed");
        else if (end === "gone") void this.load(true);
        else void this.onUnauthorized();
      });
    });
    // Each session that goes live gets the team's current voting types
    effect(() => {
      if (this.liveSession()?.id) untracked(() => void this.loadKinds(true));
    });
    // Back from reconnecting: ask the API, the lobby may have missed nothing or everything
    let previous = this.lobby.status();
    effect(() => {
      const status = this.lobby.status();
      const was = previous;
      previous = status;
      if (status === "open" && was === "reconnecting") untracked(() => void this.load(true));
    });
  }

  ngOnInit(): void {
    void this.load();
    void this.loadKinds(true);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && this.detail() && !this.failure()) {
        void this.load(true);
      }
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      this.restoreTitle();
      void this.loadKinds(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      clearTimeout(this.joinTimer);
      clearTimeout(this.confirmTimer);
      clearTimeout(this.noticeTimer);
      clearTimeout(this.copiedTimer);
      document.removeEventListener("visibilitychange", onVisible);
      this.restoreTitle();
      this.lobby.disconnect();
    });
  }

  /**
   * Loads the team's voting types for the picker: on open, when a session goes live, and when
   * the tab becomes visible (at most once a minute unless `force`). A failure keeps the list.
   */
  async loadKinds(force: boolean): Promise<void> {
    const now = Date.now();
    if (!force && now - this.kindsLoadedAt < KINDS_REFRESH_MS) return;
    this.kindsLoadedAt = now;
    try {
      this.teamKinds.set(await this.api.teamKinds(this.teamId));
    } catch {
      // Keep the previous list; the next refocus or session tries again
    }
  }

  /** Loads the room and the first page of its history; `quiet` keeps the page on failure. */
  async load(quiet = false): Promise<void> {
    if (!quiet) this.loadError.set(null);
    const at = Date.now();
    try {
      const detail = await this.api.room(this.teamId, this.roomId);
      this.applyDetail(detail, at);
    } catch (err) {
      if (isNotFound(err)) this.fail("not-found");
      else if (this.auth.status() === "signed-out") this.toSignIn();
      else if (!quiet) {
        this.loadError.set(errorMessage(err));
        this.fail("error");
      }
    }
  }

  async showMore(): Promise<void> {
    const before = this.nextBefore();
    if (before === null || this.busy()) return;
    await this.act("more", async () => {
      const page = await this.api.roomSessions(this.teamId, this.roomId, before);
      const ids = new Set(this.history().map((s) => s.id));
      this.history.update((h) => [...h, ...page.sessions.filter((s) => !ids.has(s.id))]);
      this.nextBefore.set(page.nextBefore);
    });
  }

  summary(s: TeamSessionDto): string {
    return sessionSummary(s, formatDateTime);
  }

  /** The name field selects its text on focus: Enter starts, typing replaces. */
  selectAll(event: Event): void {
    (event.target as { select?: () => void } | null)?.select?.();
  }

  async start(event?: Event): Promise<void> {
    event?.preventDefault();
    await this.act("start", async () => {
      const { session } = await this.api.startSession(
        this.teamId,
        this.roomId,
        this.sessionNameValue(),
      );
      this.expect(session);
    });
  }

  confirmEnd(): void {
    const s = this.shownSession();
    if (!s) return;
    const count = this.lobby.state()?.presentCount ?? 0;
    const room = this.roomName();
    const who = count > 1 ? `All ${count} people go` : "Everyone goes";
    this.ask({
      title: "End this session for everyone?",
      message: `${who} back to the ${room} lobby. You can resume it later from the history.`,
      confirmLabel: "End session",
      run: () =>
        this.act("end", async () => {
          await this.api.closeSession(this.teamId, s.id);
          this.expect(null);
        }),
    });
  }

  async resume(s: TeamSessionDto): Promise<void> {
    if (this.resumeBlocked()) return;
    await this.act(`resume:${s.id}`, async () => {
      try {
        const detail = await this.api.reopenSession(this.teamId, s.id);
        this.expect(detail.session);
      } catch (err) {
        if (err instanceof ApiError && err.code === ROOM_ERROR_CODES.roomBusy) {
          void this.load(true);
          throw new ApiError(err.status, err.code, "A session is already running in this room.");
        }
        if (err instanceof ApiError && err.code === ROOM_ERROR_CODES.roomArchived) {
          void this.load(true);
        }
        throw err;
      }
    });
  }

  onSessionTrouble(trouble: SessionTrouble): void {
    switch (trouble) {
      case "closed": {
        // Back to the lobby now; the lobby state (or the API) confirms
        const id = this.shownSession()?.id;
        if (id) this.endedHere.set(id);
        break;
      }
      case "removed":
        this.fail("removed");
        break;
      case "unauthorized":
        void this.onUnauthorized();
        break;
      case "refused":
        void this.load(true);
        break;
    }
  }

  async copyLink(): Promise<void> {
    const ok = await copyText(roomUrl(this.teamId, this.roomId));
    if (!ok) {
      this.say("Couldn't copy the link.");
      return;
    }
    this.copied.set(true);
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(false), 2_000);
  }

  onRoomAction(action: RoomAction): void {
    const room = this.detail()?.room;
    if (!room) return;
    switch (action) {
      case "copy":
        void this.copyLink();
        break;
      case "rename":
        this.renameError.set(null);
        this.renaming.set(true);
        break;
      case "archive":
        this.ask(archiveConfirm(room, () => this.setArchived(true), this.liveSession() !== null));
        break;
      case "unarchive":
        void this.setArchived(false);
        break;
      case "delete":
        this.ask(
          deleteConfirm(
            room,
            () =>
              this.act("delete", async () => {
                await this.api.deleteRoom(this.teamId, this.roomId);
                await this.router.navigate(["/team", this.teamId]);
              }),
            this.liveSession() !== null,
          ),
        );
        break;
    }
  }

  async rename(name: string): Promise<void> {
    if (this.busy() === "rename") return;
    this.busy.set("rename");
    this.renameError.set(null);
    try {
      const room = await this.api.updateRoom(this.teamId, this.roomId, { name });
      this.patchRoom(room);
      this.renaming.set(false);
    } catch (err) {
      this.renameError.set(nameError(err));
    } finally {
      this.busy.set(null);
    }
  }

  setArchived(archived: boolean): Promise<void> {
    return this.act(archived ? "archive" : "unarchive", async () => {
      const room = await this.api.updateRoom(this.teamId, this.roomId, { archived });
      if (archived) this.patchRoom(room);
      else await this.load(true);
    });
  }

  dismissEnded(id: string): void {
    this.dismissedEnded.set(id);
  }

  async runPending(): Promise<void> {
    const pending = this.pending();
    this.pending.set(null);
    await pending?.run();
  }

  // --- the state machine ---

  private follow(live: LobbySession | null, detail: TeamRoomDetailDto | null, failed: boolean) {
    if (failed || !detail) return;
    if (detail.room.archivedAt !== null) {
      this.cancelJoin();
      this.shownSession.set(null);
      return;
    }
    const current = this.joining() ?? this.shownSession();
    if (!this.initialized) {
      // Arriving: no transition, straight to whatever the room is doing
      this.initialized = true;
      this.shownSession.set(live);
      return;
    }
    if (live?.id === current?.id) {
      // Same session (or still none): pick up a rename
      if (live && this.shownSession()) this.shownSession.set(live);
      return;
    }
    if (!live) {
      const ended = this.shownSession();
      this.cancelJoin();
      this.shownSession.set(null);
      if (ended) {
        this.seenEnded.set(ended.id);
        this.sessionName.set(null);
        this.announce(`Session ended. You're back in the ${this.roomName()} lobby.`);
        this.actionError.set(null);
      }
      // The ended session joins the history
      void this.load(true);
      return;
    }
    if (!current) {
      this.beginJoin(live);
    } else {
      // One session replaced another without a lobby in between
      this.cancelJoin();
      this.shownSession.set(live);
    }
  }

  private beginJoin(session: LobbySession): void {
    this.joining.set(session);
    this.actionError.set(null);
    if (document.visibilityState === "hidden") {
      this.savedTitle ??= document.title;
      document.title = `● Session started · ${this.roomName()}`;
    }
    this.joinTimer = setTimeout(() => {
      const target = this.liveSession()?.id === session.id ? this.liveSession() : session;
      this.joining.set(null);
      this.shownSession.set(target);
      this.announce(`Session started by ${session.startedByName ?? "a teammate"}`);
      nextFrame(() => focusSessionHeading());
    }, JOIN_MS);
  }

  private cancelJoin(): void {
    clearTimeout(this.joinTimer);
    this.joining.set(null);
  }

  /**
   * After Start / End / Resume: the lobby normally moves everyone, this page included. If it
   * can't (not connected) or doesn't within CONFIRM_MS, apply the API's answer here.
   */
  private expect(live: TeamSessionDto | null): void {
    clearTimeout(this.confirmTimer);
    const apply = () => {
      const d = this.detail();
      if (!d || (this.liveSession()?.id ?? null) === (live?.id ?? null)) return;
      this.detail.set({ ...d, room: { ...d.room, liveSession: live } });
      this.overruleLobby();
    };
    if (this.lobby.status() !== "open") apply();
    else this.confirmTimer = setTimeout(apply, CONFIRM_MS);
  }

  /** A local change from the API's answer: newer than anything the lobby said so far. */
  private overruleLobby(): void {
    this.restAt.set(Math.max(Date.now(), this.lobbyAt() + 1));
  }

  private applyDetail(detail: TeamRoomDetailDto, at: number): void {
    const merged = mergeHistory(this.history(), this.nextBefore(), detail.history);
    this.history.set(merged.sessions);
    this.nextBefore.set(merged.nextBefore);
    this.failure.set(null);
    this.loadError.set(null);
    this.restAt.set(Math.max(at, this.restAt()));
    this.detail.set(detail);
    if (detail.room.archivedAt === null) this.lobby.connect(this.roomId);
    else this.lobby.disconnect();
    this.scrollToHighlight();
  }

  private patchRoom(room: TeamRoomDto): void {
    const d = this.detail();
    if (!d) return;
    this.detail.set({ ...d, room });
    this.overruleLobby();
    if (room.archivedAt !== null) this.lobby.disconnect();
  }

  private scrollToHighlight(): void {
    const id = this.highlightId;
    if (!id || this.highlighted || !this.history().some((s) => s.id === id)) return;
    this.highlighted = true;
    nextFrame(() => document.getElementById(`session-${id}`)?.scrollIntoView({ block: "center" }));
  }

  private fail(failure: Failure): void {
    this.cancelJoin();
    this.shownSession.set(null);
    this.failure.set(failure);
    this.lobby.disconnect();
  }

  private async onUnauthorized(): Promise<void> {
    this.lobby.disconnect();
    const user = await this.auth.refresh();
    if (user) void this.load(true);
    else this.toSignIn();
  }

  private toSignIn(): void {
    this.auth.signIn(this.router.url);
  }

  private restoreTitle(): void {
    if (this.savedTitle === null) return;
    document.title = this.savedTitle;
    this.savedTitle = null;
  }

  private announce(text: string): void {
    this.announcement.set(text);
  }

  private say(text: string): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(text);
    this.noticeTimer = setTimeout(() => this.notice.set(""), NOTICE_MS);
  }

  private ask(confirm: PendingConfirm): void {
    this.actionError.set(null);
    this.pending.set(confirm);
  }

  private async act(name: string, work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(name);
    this.actionError.set(null);
    try {
      await work();
    } catch (err) {
      if (isNotFound(err)) await this.load(true);
      else if (this.auth.status() === "signed-out") this.toSignIn();
      else this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }
}

/** Runs after the next render (zoneless CD renders within a frame). Not `afterNextRender`: that pulls ~10 kB of Angular core into the initial bundle. */
function nextFrame(fn: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(fn));
}
