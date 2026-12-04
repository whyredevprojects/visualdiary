import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { AccountMenuComponent } from "../auth/account-menu";
import { AuthService } from "../auth/auth.service";
import { errorMessage, isNotFound, TeamApiService } from "../services/team-api.service";
import { formatDateTime, plural } from "../shared/format";
import {
  canManage,
  canManageAdmins,
  LIMITS,
  type MemberDto,
  type TeamDetailDto,
  type TeamRole,
  type TeamRoomDto,
} from "../shared/team-api";
import { ConfirmDialogComponent, type PendingConfirm } from "./confirm-dialog";
import { NameDialogComponent } from "./name-dialog";
import { archiveConfirm, deleteConfirm, nameError } from "./room-actions";
import { copyText, REFRESH_MS, roomStatus, roomUrl } from "./room-format";
import { type RoomAction, RoomMenuComponent } from "./room-menu";
import { TeamKindsComponent } from "./team-kinds";

export type { PendingConfirm } from "./confirm-dialog";

export { REFRESH_MS } from "./room-format";

/** How long a "Link copied" line stays. */
const NOTICE_MS = 4_000;

/** Which name dialog is open: a new room, renaming a room, or renaming the team. */
export type NameDialog =
  | { kind: "new-room" }
  | { kind: "rename-room"; room: TeamRoomDto }
  | { kind: "rename-team" };

/** What the `⋯` menu of a row in Members offers (section 3.3 of custom-kinds-ux.md). */
export type MemberAction = "make-admin" | "remove-admin" | "make-owner" | "remove";

const YOU_ARE: Record<TeamRole, string> = {
  owner: "the owner",
  admin: "an admin",
  member: "a member",
};

const byName = (a: TeamRoomDto, b: TeamRoomDto) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/**
 * A team: its rooms (each a permanent link with its own lobby and history), what's live now,
 * the invite link (dialog), members and archived rooms (collapsed), and team management.
 */
@Component({
  selector: "app-team-page",
  imports: [
    RouterLink,
    AccountMenuComponent,
    ConfirmDialogComponent,
    NameDialogComponent,
    RoomMenuComponent,
    TeamKindsComponent,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="page wa-stack wa-gap-xl">
      <nav class="top">
        <a routerLink="/" class="back"><wa-icon name="arrow-left"></wa-icon> Your teams</a>
        <app-account-menu />
      </nav>

      @if (notFound()) {
        <wa-callout variant="warning">
          <wa-icon slot="icon" name="triangle-exclamation"></wa-icon>
          This team doesn't exist, or you're not a member of it.
        </wa-callout>
      } @else if (loadError(); as message) {
        <wa-callout variant="danger" role="alert">
          <wa-icon slot="icon" name="circle-exclamation"></wa-icon>
          {{ message }}
          <wa-button size="s" appearance="plain" variant="brand" (click)="load()">
            Try again
          </wa-button>
        </wa-callout>
      } @else if (team(); as t) {
        <header class="head">
          <div class="wa-stack wa-gap-2xs title">
            <h1 [title]="t.name">{{ t.name }}</h1>
            <p class="meta">
              {{ plural(t.members.length, "member") }} · you're {{ youAre[t.role] }}
            </p>
          </div>
          <div class="wa-cluster wa-gap-xs">
            <wa-button
              class="invite-button"
              size="s"
              appearance="outlined"
              variant="neutral"
              (click)="inviteOpen.set(true)"
            >
              <wa-icon slot="start" name="user-plus"></wa-icon>
              Invite
            </wa-button>
            <wa-dropdown placement="bottom-end" (wa-select)="onTeamMenu($event)">
              <wa-button
                slot="trigger"
                size="s"
                appearance="outlined"
                variant="neutral"
                aria-label="Team actions"
              >
                <wa-icon name="ellipsis" label="Team actions"></wa-icon>
              </wa-button>
              <wa-dropdown-item value="invite" class="narrow-only">
                <wa-icon slot="icon" name="user-plus"></wa-icon>
                Invite
              </wa-dropdown-item>
              @if (canManage()) {
                <wa-dropdown-item value="rename">
                  <wa-icon slot="icon" name="pen"></wa-icon>
                  Rename team
                </wa-dropdown-item>
              }
              <wa-dropdown-item value="leave">
                <wa-icon slot="icon" name="arrow-right-from-bracket"></wa-icon>
                Leave team
              </wa-dropdown-item>
              @if (isOwner()) {
                <wa-divider></wa-divider>
                <wa-dropdown-item value="delete" variant="danger">
                  <wa-icon slot="icon" name="trash"></wa-icon>
                  Delete team
                </wa-dropdown-item>
              }
            </wa-dropdown>
          </div>
        </header>

        @if (actionError(); as message) {
          <wa-callout variant="danger" role="alert">
            <wa-icon slot="icon" name="circle-exclamation"></wa-icon>
            {{ message }}
          </wa-callout>
        }
        <p class="notice" role="status">{{ notice() }}</p>

        @if (liveRooms().length > 0) {
          <section class="live-now" aria-labelledby="live-now-heading">
            <h2 id="live-now-heading" class="eyebrow">
              <span class="dot" aria-hidden="true"></span> Live now
            </h2>
            <ul>
              @for (r of liveRooms(); track r.id) {
                <li>
                  <span class="live-text">
                    <strong [title]="r.name">{{ r.name }}</strong>
                    — “{{ r.liveSession?.name }}”
                    @if (r.present !== null) {
                      · {{ r.present === 0 ? "nobody here" : plural(r.present, "person", "people") }}
                    }
                  </span>
                  <wa-button
                    size="s"
                    variant="brand"
                    [attr.href]="roomHref(r)"
                    (click)="open($event, r)"
                  >
                    Join
                  </wa-button>
                </li>
              }
            </ul>
          </section>
        }

        <section class="wa-stack wa-gap-s" aria-labelledby="rooms-heading">
          <div class="section-head">
            <h2 id="rooms-heading">Rooms</h2>
            <div class="wa-cluster wa-gap-s">
              @if (atRoomLimit()) {
                <span class="meta">Archive a room to add another</span>
              }
              <wa-button
                size="s"
                variant="brand"
                appearance="outlined"
                [disabled]="atRoomLimit()"
                (click)="openNameDialog({ kind: 'new-room' })"
              >
                <wa-icon slot="start" name="plus"></wa-icon>
                New room
              </wa-button>
            </div>
          </div>

          @if (rooms().length > 0) {
            <ul class="rooms">
              @for (row of roomRows(); track row.room.id) {
                <li>
                  <a
                    class="room-link"
                    [routerLink]="roomLink(row.room)"
                    [attr.aria-label]="row.room.name + ', ' + row.status.spoken"
                  >
                    <span class="room-name" [title]="row.room.name">{{ row.room.name }}</span>
                    <span class="status" [class.live]="row.status.kind === 'live'">
                      @if (row.status.kind === "live") {
                        <span class="dot" aria-hidden="true"></span>
                      }
                      {{ row.status.text }}
                    </span>
                    <wa-icon name="chevron-right" class="chevron"></wa-icon>
                  </a>
                  <app-room-menu
                    [room]="row.room"
                    [canManage]="canManage()"
                    (action)="onRoomAction(row.room, $event)"
                  />
                </li>
              }
            </ul>
            @if (rooms().length === 1) {
              <p class="meta">
                Add a room for each project or product owner. Each one keeps its own link and
                history.
              </p>
            }
          } @else {
            <div class="empty">
              <wa-icon name="door-open" class="empty-icon"></wa-icon>
              <p>
                No rooms yet. A room is a permanent place for one kind of estimation: a project, a
                product owner, a ceremony.
              </p>
              <wa-button variant="brand" (click)="openNameDialog({ kind: 'new-room' })">
                <wa-icon slot="start" name="plus"></wa-icon>
                Create a room
              </wa-button>
            </div>
          }
        </section>

        <div class="wa-stack wa-gap-s">
          <wa-details>
            <span slot="summary" class="summary">Members ({{ t.members.length }})</span>
            <ul class="rows">
              @for (m of t.members; track m.userId) {
                <li>
                  <div class="wa-stack wa-gap-3xs">
                    <span class="name">
                      {{ m.name }}
                      @if (m.userId === me()) {
                        (you)
                      }
                      @if (m.role === "owner") {
                        <wa-badge variant="brand" appearance="outlined">Owner</wa-badge>
                      } @else if (m.role === "admin") {
                        <wa-badge variant="neutral" appearance="outlined">Admin</wa-badge>
                      }
                    </span>
                    <span class="meta">Joined {{ formatDateTime(m.joinedAt) }}</span>
                  </div>
                  @if (memberActions(m); as actions) {
                    @if (actions.length > 0) {
                      <wa-dropdown placement="bottom-end" (wa-select)="onMemberMenu(m, $event)">
                        <wa-button
                          slot="trigger"
                          size="s"
                          appearance="plain"
                          variant="neutral"
                          [loading]="busy()?.endsWith(':' + m.userId) ?? false"
                          [attr.aria-label]="'Actions for ' + m.name"
                        >
                          <wa-icon name="ellipsis" label="Actions"></wa-icon>
                        </wa-button>
                        @if (actions.includes("make-admin")) {
                          <wa-dropdown-item value="make-admin">
                            <wa-icon slot="icon" name="user-shield"></wa-icon>
                            Make admin
                          </wa-dropdown-item>
                        }
                        @if (actions.includes("remove-admin")) {
                          <wa-dropdown-item value="remove-admin">
                            <wa-icon slot="icon" name="user"></wa-icon>
                            Remove admin
                          </wa-dropdown-item>
                        }
                        @if (actions.includes("make-owner")) {
                          <wa-dropdown-item value="make-owner">
                            <wa-icon slot="icon" name="crown"></wa-icon>
                            Make owner
                          </wa-dropdown-item>
                        }
                        @if (actions.length > 1) {
                          <wa-divider></wa-divider>
                        }
                        <wa-dropdown-item value="remove" variant="danger">
                          <wa-icon slot="icon" name="user-minus"></wa-icon>
                          Remove
                        </wa-dropdown-item>
                      </wa-dropdown>
                    }
                  }
                </li>
              }
            </ul>
            @if (ownerMustHandOver()) {
              <p class="meta">To leave the team, make someone else the owner first.</p>
            }
          </wa-details>

          <app-team-kinds
            [teamId]="teamId"
            [kinds]="t.kinds"
            [canManage]="canManage()"
            (changed)="load(true)"
          />

          @if (archivedRooms().length > 0) {
            <wa-details>
              <span slot="summary" class="summary">
                Archived rooms ({{ archivedRooms().length }})
              </span>
              <ul class="rooms">
                @for (r of archivedRooms(); track r.id) {
                  <li>
                    <a
                      class="room-link"
                      [routerLink]="roomLink(r)"
                      [attr.aria-label]="r.name + ', archived, ' + plural(r.sessionCount, 'session')"
                    >
                      <span class="room-name" [title]="r.name">{{ r.name }}</span>
                      <span class="status">{{ plural(r.sessionCount, "session") }}</span>
                      <wa-icon name="chevron-right" class="chevron"></wa-icon>
                    </a>
                    <app-room-menu
                      [room]="r"
                      [canManage]="canManage()"
                      (action)="onRoomAction(r, $event)"
                    />
                  </li>
                }
              </ul>
            </wa-details>
          }
        </div>
      } @else {
        <wa-spinner aria-label="Loading the team"></wa-spinner>
      }
    </div>

    <wa-dialog label="Invite people" [open]="inviteOpen()" (wa-after-hide)="onInviteHidden($event)">
      <div class="wa-stack wa-gap-m">
        @if (inviteUrl(); as url) {
          <p class="meta">Anyone signed in who opens this link can join {{ team()?.name }}.</p>
          <div class="wa-cluster wa-gap-xs grow">
            <wa-input readonly aria-label="Invite link" [value]="url"></wa-input>
            <wa-copy-button [value]="url" copy-label="Copy invite link"></wa-copy-button>
          </div>
        } @else if (canManage()) {
          <p class="meta">There's no invite link. Create one to let people join.</p>
        } @else {
          <p class="meta">
            There's no invite link. Ask {{ owner()?.name ?? "the owner" }} to create one.
          </p>
        }
      </div>
      @if (canManage()) {
        <wa-button
          slot="footer"
          appearance="outlined"
          variant="neutral"
          [loading]="busy() === 'invite'"
          (click)="confirmRegenerate()"
        >
          <wa-icon slot="start" name="rotate"></wa-icon>
          {{ team()?.invite ? "Create a new link" : "Create a link" }}
        </wa-button>
      }
      <wa-button slot="footer" variant="brand" (click)="inviteOpen.set(false)">Done</wa-button>
    </wa-dialog>

    <app-confirm-dialog
      [confirm]="pending()"
      (accepted)="runPending()"
      (cancelled)="pending.set(null)"
    />

    <app-name-dialog
      [open]="!!nameDialog()"
      [label]="nameDialogText().label"
      [fieldLabel]="nameDialogText().field"
      [placeholder]="nameDialogText().placeholder"
      [value]="nameDialogText().value"
      [maxlength]="nameDialogText().max"
      [submitLabel]="nameDialogText().submit"
      [busy]="busy() === 'name'"
      [error]="nameError()"
      (submitted)="submitName($event)"
      (closed)="nameDialog.set(null)"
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
    }
    .back {
      display: inline-flex;
      align-items: center;
      gap: var(--wa-space-2xs);
      color: var(--wa-color-brand-on-quiet);
      text-decoration: none;
    }
    .head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: var(--wa-space-m);
    }
    .title {
      min-width: 0;
    }
    h1 {
      margin: 0;
      font-size: 2rem;
      color: var(--wa-color-brand-fill-loud);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    h2 {
      margin: 0;
      font-size: var(--wa-font-size-l);
      color: var(--wa-color-text-normal);
    }
    .meta {
      margin: 0;
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-text-quiet);
    }
    .notice {
      margin: 0;
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-success-on-quiet);
    }
    .notice:empty {
      display: none;
    }
    .dot {
      display: inline-block;
      width: 0.55em;
      height: 0.55em;
      border-radius: 50%;
      background: var(--wa-color-brand-fill-loud);
      flex-shrink: 0;
    }

    .live-now {
      padding: var(--wa-space-m) var(--wa-space-l);
      border-radius: var(--wa-border-radius-l);
      background: var(--wa-color-brand-fill-quiet);
      border: var(--wa-border-width-s) solid var(--wa-color-brand-border-quiet);
    }
    .eyebrow {
      display: flex;
      align-items: center;
      gap: var(--wa-space-xs);
      font-size: var(--wa-font-size-xs);
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--wa-color-brand-on-quiet);
    }
    .live-now ul {
      list-style: none;
      margin: var(--wa-space-xs) 0 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-xs);
    }
    .live-now li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--wa-space-m);
    }
    .live-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--wa-space-s);
      flex-wrap: wrap;
    }
    .rooms {
      list-style: none;
      margin: 0;
      padding: 0;
      border: var(--wa-border-width-s) solid var(--wa-color-surface-border);
      border-radius: var(--wa-border-radius-l);
      background: var(--wa-color-surface-default);
      overflow: hidden;
    }
    .rooms li {
      display: flex;
      align-items: center;
      gap: var(--wa-space-2xs);
      padding-right: var(--wa-space-xs);
    }
    .rooms li + li {
      border-top: var(--wa-border-width-s) solid var(--wa-color-surface-border);
    }
    .rooms li:hover {
      background: var(--wa-color-neutral-fill-quiet);
    }
    .room-link {
      flex: 1;
      min-width: 0;
      display: grid;
      grid-template-columns: minmax(0, 14rem) 1fr auto;
      align-items: center;
      gap: var(--wa-space-m);
      padding: var(--wa-space-m) var(--wa-space-s) var(--wa-space-m) var(--wa-space-l);
      color: inherit;
      text-decoration: none;
    }
    .room-link:focus-visible {
      outline: var(--wa-focus-ring);
      outline-offset: calc(-1 * var(--wa-focus-ring-width));
    }
    .room-name {
      font-weight: 600;
      color: var(--wa-color-text-normal);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .status {
      display: inline-flex;
      align-items: center;
      gap: var(--wa-space-xs);
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-text-quiet);
    }
    .status.live {
      color: var(--wa-color-brand-on-quiet);
      font-weight: 600;
    }
    .empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: var(--wa-space-m);
      padding: var(--wa-space-2xl) var(--wa-space-l);
      text-align: center;
      border: var(--wa-border-width-s) dashed var(--wa-color-surface-border);
      border-radius: var(--wa-border-radius-l);
    }
    .empty p {
      margin: 0;
      max-width: 28rem;
      color: var(--wa-color-text-quiet);
    }
    .empty-icon {
      font-size: 2rem;
      color: var(--wa-color-brand-on-quiet);
    }

    .summary {
      font-weight: 600;
    }
    .rows {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .rows li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--wa-space-s);
      padding: var(--wa-space-s) 0;
    }
    .rows li + li {
      border-top: var(--wa-border-width-s) solid var(--wa-color-surface-border);
    }
    .name {
      font-weight: 600;
      color: var(--wa-color-text-normal);
    }
    .grow wa-input {
      flex: 1;
      min-width: 12rem;
    }
    .narrow-only {
      display: none;
    }

    @media (max-width: 480px) {
      .invite-button {
        display: none;
      }
      .narrow-only {
        display: flex;
      }
      .room-link {
        grid-template-columns: 1fr auto;
        row-gap: var(--wa-space-3xs);
      }
      .room-link .status {
        grid-row: 2;
      }
      .room-link .chevron {
        grid-row: 1 / span 2;
        grid-column: 2;
      }
    }
  `,
})
export class TeamPageComponent implements OnInit {
  private readonly api = inject(TeamApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly plural = plural;
  readonly formatDateTime = formatDateTime;
  readonly youAre = YOU_ARE;

  readonly teamId = this.route.snapshot.paramMap.get("teamId") ?? "";
  readonly team = signal<TeamDetailDto | null>(null);
  readonly notFound = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  /** A short confirmation ("Link copied"), announced politely. */
  readonly notice = signal("");
  /** Which action is running (e.g. "remove:{userId}"), for its button's spinner. */
  readonly busy = signal<string | null>(null);
  /** The team's current invite link, shown to every member. */
  readonly inviteUrl = computed(() => {
    const path = this.team()?.invite?.path;
    return path ? `${location.origin}${path}` : null;
  });

  readonly inviteOpen = signal(false);
  readonly pending = signal<PendingConfirm | null>(null);
  readonly nameDialog = signal<NameDialog | null>(null);
  readonly nameError = signal<string | null>(null);

  readonly me = computed(() => this.auth.user()?.id ?? null);
  readonly isOwner = computed(() => this.team()?.role === "owner");
  /** Owner or admin: rename, invite link, members, rooms, voting types. */
  readonly canManage = computed(() => canManage(this.team()?.role ?? "member"));
  readonly owner = computed(() => this.team()?.members.find((m) => m.role === "owner") ?? null);
  /** The owner can't leave while others remain (they'd leave the team without an owner). */
  readonly ownerMustHandOver = computed(
    () => this.isOwner() && (this.team()?.members.length ?? 0) > 1,
  );

  /** Non-archived rooms, alphabetical (case-insensitive): a room never moves. */
  readonly rooms = computed(() => [...(this.team()?.rooms ?? [])].sort(byName));
  readonly archivedRooms = computed(() => [...(this.team()?.archivedRooms ?? [])].sort(byName));
  readonly roomRows = computed(() => {
    const now = Date.now();
    return this.rooms().map((room) => ({ room, status: roomStatus(room, now) }));
  });
  readonly liveRooms = computed(() => this.rooms().filter((r) => r.liveSession !== null));
  readonly atRoomLimit = computed(() => this.rooms().length >= LIMITS.roomsPerTeam);

  readonly nameDialogText = computed(() => {
    const d = this.nameDialog();
    if (d?.kind === "rename-team") {
      return {
        label: "Rename team",
        field: "Team name",
        placeholder: "",
        value: this.team()?.name ?? "",
        max: LIMITS.teamNameMax,
        submit: "Save",
      };
    }
    return {
      label: d?.kind === "rename-room" ? "Rename room" : "New room",
      field: "Room name",
      placeholder: "e.g. Checkout, or Priya's backlog",
      value: d?.kind === "rename-room" ? d.room.name : "",
      max: LIMITS.roomNameMax,
      submit: d?.kind === "rename-room" ? "Save" : "Create",
    };
  });

  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  ngOnInit(): void {
    void this.load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && this.team()) void this.load(true);
    }, REFRESH_MS);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      clearTimeout(this.noticeTimer);
    });
  }

  /** Loads the team; `quiet` refreshes keep what's shown when they fail. */
  async load(quiet = false): Promise<void> {
    if (!quiet) this.loadError.set(null);
    try {
      this.show(await this.api.team(this.teamId));
    } catch (err) {
      if (isNotFound(err)) {
        this.notFound.set(true);
        this.team.set(null);
      } else if (!quiet) {
        this.loadError.set(errorMessage(err));
      }
    }
  }

  roomLink(r: TeamRoomDto): string[] {
    return ["/team", this.teamId, "room", r.id];
  }

  roomHref(r: TeamRoomDto): string {
    return `/team/${this.teamId}/room/${r.id}`;
  }

  /** Join buttons are links (open in a new tab works); a plain click routes in the app. */
  open(event: MouseEvent, r: TeamRoomDto): void {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    void this.router.navigate(this.roomLink(r));
  }

  onTeamMenu(event: Event): void {
    const value = (event as CustomEvent<{ item?: { value?: string } }>).detail?.item?.value;
    if (value === "invite") this.inviteOpen.set(true);
    else if (value === "rename") this.openNameDialog({ kind: "rename-team" });
    else if (value === "leave") this.confirmLeave();
    else if (value === "delete") this.confirmDelete();
  }

  /** The row menu's items for member `m`, for the caller's role (hidden when not allowed). */
  memberActions(m: MemberDto): MemberAction[] {
    const role = this.team()?.role ?? "member";
    if (m.role === "owner" || m.userId === this.me() || !canManage(role)) return [];
    if (!canManageAdmins(role)) return m.role === "member" ? ["remove"] : [];
    return [
      m.role === "admin" ? "remove-admin" : "make-admin",
      ...(role === "owner" ? (["make-owner"] as const) : []),
      "remove",
    ];
  }

  onMemberMenu(m: MemberDto, event: Event): void {
    const value = (event as CustomEvent<{ item?: { value?: string } }>).detail?.item?.value;
    if (value === "make-admin") this.confirmMakeAdmin(m);
    else if (value === "remove-admin") void this.removeAdmin(m);
    else if (value === "make-owner") this.confirmMakeOwner(m);
    else if (value === "remove") this.confirmRemove(m);
  }

  onRoomAction(room: TeamRoomDto, action: RoomAction): void {
    switch (action) {
      case "copy":
        void this.copyLink(room);
        break;
      case "rename":
        this.openNameDialog({ kind: "rename-room", room });
        break;
      case "archive":
        this.ask(archiveConfirm(room, () => this.setArchived(room, true)));
        break;
      case "unarchive":
        void this.setArchived(room, false);
        break;
      case "delete":
        this.ask(
          deleteConfirm(room, () =>
            this.act(`delete-room:${room.id}`, async () => {
              await this.api.deleteRoom(this.teamId, room.id);
              this.patchRooms((rooms) => rooms.filter((r) => r.id !== room.id));
            }),
          ),
        );
        break;
    }
  }

  async copyLink(room: TeamRoomDto): Promise<void> {
    const ok = await copyText(roomUrl(this.teamId, room.id));
    this.say(ok ? `Link to ${room.name} copied.` : "Couldn't copy the link.");
  }

  openNameDialog(dialog: NameDialog): void {
    this.nameError.set(null);
    this.actionError.set(null);
    this.nameDialog.set(dialog);
  }

  /** The name dialog's submit: create a room, rename a room or rename the team. */
  async submitName(name: string): Promise<void> {
    const dialog = this.nameDialog();
    if (!dialog || this.busy() === "name") return;
    this.busy.set("name");
    this.nameError.set(null);
    try {
      if (dialog.kind === "new-room") {
        const room = await this.api.createRoom(this.teamId, name);
        this.patchRooms((rooms) => [...rooms, room]);
        this.say(`${room.name} created. Copy its link from its menu.`);
      } else if (dialog.kind === "rename-room") {
        const room = await this.api.updateRoom(this.teamId, dialog.room.id, { name });
        this.patchRooms((rooms) => rooms.map((r) => (r.id === room.id ? room : r)));
      } else {
        this.show(await this.api.renameTeam(this.teamId, name));
      }
      this.nameDialog.set(null);
    } catch (err) {
      this.nameError.set(nameError(err));
    } finally {
      this.busy.set(null);
    }
  }

  confirmRegenerate(): void {
    const t = this.team();
    if (!t) return;
    const run = () =>
      this.act("invite", async () => {
        const invite = await this.api.regenerateInvite(this.teamId);
        this.team.update((current) => (current ? { ...current, invite } : current));
      });
    if (!t.invite) {
      void run();
      return;
    }
    this.ask({
      title: "Create a new invite link?",
      message: "The current link stops working. People who already joined stay in the team.",
      confirmLabel: "Create new link",
      run,
    });
  }

  confirmMakeAdmin(m: MemberDto): void {
    this.ask({
      title: `Make ${m.name} an admin?`,
      message:
        "Admins can rename the team, replace the invite link, make and remove admins, remove " +
        "members, and archive and delete rooms. They can't delete the team or change its owner.",
      confirmLabel: "Make admin",
      variant: "brand",
      run: () =>
        this.act(`admin:${m.userId}`, async () => {
          this.show(await this.api.makeAdmin(this.teamId, m.userId));
        }),
    });
  }

  /** No confirm: it's reversible, and the voting types they enabled stay. */
  removeAdmin(m: MemberDto): Promise<void> {
    return this.act(`admin:${m.userId}`, async () => {
      this.show(await this.api.removeAdmin(this.teamId, m.userId));
    });
  }

  confirmMakeOwner(m: MemberDto): void {
    this.ask({
      title: `Make ${m.name} the owner?`,
      message:
        "They'll be able to delete the team and manage its admins. You'll stay in the team as an admin.",
      confirmLabel: "Make owner",
      run: () =>
        this.act(`owner:${m.userId}`, async () => {
          this.show(await this.api.makeOwner(this.teamId, m.userId));
        }),
    });
  }

  confirmRemove(m: MemberDto): void {
    this.ask({
      title: `Remove ${m.name}?`,
      message:
        "They'll be disconnected from the team's rooms. They can rejoin with the invite link.",
      confirmLabel: "Remove",
      run: () =>
        this.act(`remove:${m.userId}`, async () => {
          await this.api.removeMember(this.teamId, m.userId);
          await this.load(true);
        }),
    });
  }

  confirmLeave(): void {
    const t = this.team();
    if (!t) return;
    if (this.ownerMustHandOver()) {
      this.actionError.set(
        "Make someone else the owner before you leave (open Members to pick someone).",
      );
      return;
    }
    const last = t.members.length === 1;
    this.ask({
      title: last ? "Leave and delete the team?" : `Leave ${t.name}?`,
      message: last
        ? "You're the only member, so leaving deletes the team and its rooms."
        : "You'll need the invite link to rejoin.",
      confirmLabel: last ? "Leave and delete" : "Leave team",
      run: () =>
        this.act("leave", async () => {
          await this.api.leaveTeam(this.teamId);
          await this.router.navigateByUrl("/");
        }),
    });
  }

  confirmDelete(): void {
    const t = this.team();
    if (!t) return;
    this.ask({
      title: `Delete ${t.name}?`,
      message: "The team, its rooms and all their sessions are deleted. This can't be undone.",
      confirmLabel: "Delete team",
      run: () =>
        this.act("delete", async () => {
          await this.api.deleteTeam(this.teamId);
          await this.router.navigateByUrl("/");
        }),
    });
  }

  async runPending(): Promise<void> {
    const pending = this.pending();
    this.pending.set(null);
    await pending?.run();
  }

  /** Only the invite dialog's own hide (not a nested element's) closes it. */
  onInviteHidden(event: Event): void {
    if (event.target === event.currentTarget) this.inviteOpen.set(false);
  }

  private setArchived(room: TeamRoomDto, archived: boolean): Promise<void> {
    return this.act(`${archived ? "archive" : "unarchive"}:${room.id}`, async () => {
      await this.api.updateRoom(this.teamId, room.id, { archived });
      // Archiving ends a live session and moves the room between lists: reload the whole team
      await this.load(true);
    });
  }

  private patchRooms(change: (rooms: TeamRoomDto[]) => TeamRoomDto[]): void {
    this.team.update((t) => (t ? { ...t, rooms: change(t.rooms) } : t));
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
      this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }

  private show(team: TeamDetailDto): void {
    this.notFound.set(false);
    this.loadError.set(null);
    this.team.set(team);
  }
}
