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
import { inputValue } from "../auth/sign-in-fields";
import { errorMessage, isNotFound, TeamApiService } from "../services/team-api.service";
import { formatDateTime, plural } from "../shared/format";
import {
  LIMITS,
  type MemberDto,
  type TeamDetailDto,
  type TeamSessionDto,
} from "../shared/team-api";
import { forgetInvite, readInvite, rememberInvite } from "./invite-links";

/** A destructive or link-breaking action waiting for the confirm dialog. */
export interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  run: () => Promise<void>;
}

/** Team details refresh this often while the page is visible (participant counts, sessions). */
export const REFRESH_MS = 30_000;

/**
 * A team: its sessions (start, join, close, reopen), its members and, for the owner, the invite
 * link and team management.
 */
@Component({
  selector: "app-team-page",
  imports: [RouterLink, AccountMenuComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="page wa-stack wa-gap-l">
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
        <header class="wa-stack wa-gap-2xs">
          <div class="wa-cluster wa-gap-s title">
            <h1>{{ t.name }}</h1>
            @if (isOwner()) {
              <wa-button size="s" appearance="plain" variant="neutral" (click)="startRename()">
                <wa-icon name="pen" label="Rename team"></wa-icon>
              </wa-button>
            }
          </div>
          <p class="meta">
            {{ plural(t.members.length, "member") }} · you're
            {{ isOwner() ? "the owner" : "a member" }}
          </p>
        </header>

        @if (actionError(); as message) {
          <wa-callout variant="danger" role="alert">
            <wa-icon slot="icon" name="circle-exclamation"></wa-icon>
            {{ message }}
          </wa-callout>
        }

        <wa-card>
          <div class="wa-stack wa-gap-m">
            <h2>Sessions</h2>
            <form class="wa-cluster wa-gap-s grow" novalidate (submit)="startSession($event)">
              <wa-input
                placeholder="e.g. Sprint 42 refinement"
                aria-label="Session name"
                [attr.maxlength]="maxSessionName"
                [value]="sessionName()"
                (input)="sessionName.set(inputValue($event))"
              ></wa-input>
              <wa-button
                type="submit"
                variant="brand"
                [loading]="creatingSession()"
                [disabled]="!sessionName().trim()"
              >
                <wa-icon slot="start" name="plus"></wa-icon>
                Start session
              </wa-button>
            </form>

            <ul class="rows">
              @for (s of t.openSessions; track s.id) {
                <li>
                  <div class="wa-stack wa-gap-3xs">
                    <a class="name" [routerLink]="sessionLink(s)">{{ s.name }}</a>
                    <span class="meta">
                      Started by {{ s.createdByName ?? "a former member" }},
                      {{ formatDateTime(s.createdAt) }}
                      @if (s.participants !== null) {
                        · {{ plural(s.participants, "person", "people") }} in the room
                      }
                    </span>
                  </div>
                  <div class="wa-cluster wa-gap-xs actions">
                    <wa-button size="s" variant="brand" [attr.href]="sessionHref(s)" (click)="join($event, s)">
                      Join
                    </wa-button>
                    <wa-button
                      size="s"
                      appearance="outlined"
                      variant="neutral"
                      [loading]="busy() === 'close:' + s.id"
                      (click)="confirmClose(s)"
                    >
                      Close
                    </wa-button>
                  </div>
                </li>
              } @empty {
                <li class="empty">No open sessions. Start one above.</li>
              }
            </ul>

            @if (t.closedSessions.length > 0) {
              <h3>Recently closed</h3>
              <ul class="rows">
                @for (s of t.closedSessions; track s.id) {
                  <li>
                    <div class="wa-stack wa-gap-3xs">
                      <span class="name">{{ s.name }}</span>
                      <span class="meta">
                        Closed{{ s.closedByName ? " by " + s.closedByName : "" }},
                        {{ formatDateTime(s.closedAt ?? s.createdAt) }}
                      </span>
                    </div>
                    <wa-button
                      size="s"
                      appearance="outlined"
                      variant="neutral"
                      [loading]="busy() === 'reopen:' + s.id"
                      (click)="reopen(s)"
                    >
                      Reopen
                    </wa-button>
                  </li>
                }
              </ul>
            }
          </div>
        </wa-card>

        <wa-card>
          <div class="wa-stack wa-gap-m">
            <h2>Invite link</h2>
            @if (isOwner()) {
              @if (inviteUrl(); as url) {
                <p class="meta">Anyone signed in who opens this link can join {{ t.name }}.</p>
                <div class="wa-cluster wa-gap-xs grow">
                  <wa-input readonly aria-label="Invite link" [value]="url"></wa-input>
                  <wa-copy-button [value]="url" copy-label="Copy invite link"></wa-copy-button>
                </div>
              } @else if (t.invite) {
                <p class="meta">
                  The invite link was created {{ formatDateTime(t.invite.createdAt) }}. For safety
                  it can only be shown when it's created (or on the device that created it). Create
                  a new link to copy it; the current one then stops working.
                </p>
              } @else {
                <p class="meta">There's no invite link. Create one to let people join.</p>
              }
              <div>
                <wa-button
                  size="s"
                  appearance="outlined"
                  variant="neutral"
                  [loading]="busy() === 'invite'"
                  (click)="confirmRegenerate()"
                >
                  <wa-icon slot="start" name="rotate"></wa-icon>
                  {{ t.invite ? "Create a new link" : "Create a link" }}
                </wa-button>
              </div>
            } @else {
              <p class="meta">
                Ask {{ owner()?.name ?? "the owner" }} for the team's invite link.
              </p>
            }
          </div>
        </wa-card>

        <wa-card>
          <div class="wa-stack wa-gap-m">
            <h2>Members</h2>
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
                      }
                    </span>
                    <span class="meta">{{ m.email }}</span>
                  </div>
                  @if (isOwner() && m.userId !== me()) {
                    <div class="wa-cluster wa-gap-xs actions">
                      <wa-button
                        size="s"
                        appearance="plain"
                        variant="neutral"
                        [loading]="busy() === 'owner:' + m.userId"
                        (click)="confirmMakeOwner(m)"
                      >
                        Make owner
                      </wa-button>
                      <wa-button
                        size="s"
                        appearance="plain"
                        variant="danger"
                        [loading]="busy() === 'remove:' + m.userId"
                        (click)="confirmRemove(m)"
                      >
                        Remove
                      </wa-button>
                    </div>
                  }
                </li>
              }
            </ul>
            <div class="wa-cluster wa-gap-s">
              <wa-button
                size="s"
                appearance="outlined"
                variant="danger"
                [disabled]="ownerMustHandOver()"
                [loading]="busy() === 'leave'"
                (click)="confirmLeave()"
              >
                Leave team
              </wa-button>
              @if (ownerMustHandOver()) {
                <span class="meta">Make someone else the owner before you leave.</span>
              }
              @if (isOwner()) {
                <wa-button
                  size="s"
                  appearance="plain"
                  variant="danger"
                  [loading]="busy() === 'delete'"
                  (click)="confirmDelete()"
                >
                  Delete team
                </wa-button>
              }
            </div>
          </div>
        </wa-card>
      } @else {
        <wa-spinner aria-label="Loading the team"></wa-spinner>
      }
    </div>

    <wa-dialog
      [label]="pending()?.title ?? ''"
      [open]="!!pending()"
      (wa-after-hide)="onDialogHidden($event, 'confirm')"
    >
      <p>{{ pending()?.message }}</p>
      <wa-button slot="footer" appearance="outlined" variant="neutral" (click)="pending.set(null)">
        Cancel
      </wa-button>
      <wa-button slot="footer" variant="danger" (click)="runPending()">
        {{ pending()?.confirmLabel }}
      </wa-button>
    </wa-dialog>

    <wa-dialog label="Rename team" [open]="renaming()" (wa-after-hide)="onDialogHidden($event, 'rename')">
      <form class="wa-stack wa-gap-s" novalidate (submit)="rename($event)">
        <wa-input
          label="Team name"
          required
          [attr.maxlength]="maxTeamName"
          [value]="renameDraft()"
          (input)="renameDraft.set(inputValue($event))"
        ></wa-input>
        @if (renameError()) {
          <p class="error" role="alert">{{ renameError() }}</p>
        }
      </form>
      <wa-button slot="footer" appearance="outlined" variant="neutral" (click)="renaming.set(false)">
        Cancel
      </wa-button>
      <wa-button slot="footer" variant="brand" [loading]="busy() === 'rename'" (click)="rename()">
        Save
      </wa-button>
    </wa-dialog>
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
    h1 {
      margin: 0;
      font-size: 2rem;
      color: var(--wa-color-brand-fill-loud);
    }
    h2 {
      margin: 0;
      font-size: var(--wa-font-size-l);
      color: var(--wa-color-text-normal);
    }
    h3 {
      margin: var(--wa-space-s) 0 0;
      font-size: var(--wa-font-size-m);
    }
    .meta,
    .empty,
    .error {
      margin: 0;
      font-size: var(--wa-font-size-s);
    }
    .error {
      color: var(--wa-color-danger-on-quiet);
    }
    wa-card {
      --spacing: var(--wa-space-l);
    }
    .grow wa-input {
      flex: 1;
      min-width: 12rem;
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
      border-top: var(--wa-border-width-s) solid var(--wa-color-surface-border);
    }
    .name {
      font-weight: 600;
      color: var(--wa-color-text-normal);
    }
    a.name {
      color: var(--wa-color-brand-on-quiet);
    }
  `,
})
export class TeamPageComponent implements OnInit {
  private readonly api = inject(TeamApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly inputValue = inputValue;
  readonly plural = plural;
  readonly formatDateTime = formatDateTime;
  readonly maxSessionName = LIMITS.sessionNameMax;
  readonly maxTeamName = LIMITS.teamNameMax;

  readonly teamId = this.route.snapshot.paramMap.get("teamId") ?? "";
  readonly team = signal<TeamDetailDto | null>(null);
  readonly notFound = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  /** Which action is running (e.g. "close:{sessionId}"), for its button's spinner. */
  readonly busy = signal<string | null>(null);
  /** The invite link created on this device, while it's still the team's current one. */
  readonly invitePath = signal<string | null>(null);
  readonly inviteUrl = computed(() => {
    const path = this.invitePath();
    return path ? `${location.origin}${path}` : null;
  });

  readonly sessionName = signal("");
  readonly creatingSession = signal(false);
  readonly pending = signal<PendingConfirm | null>(null);
  readonly renaming = signal(false);
  readonly renameDraft = signal("");
  readonly renameError = signal<string | null>(null);

  readonly me = computed(() => this.auth.user()?.id ?? null);
  readonly isOwner = computed(() => this.team()?.role === "owner");
  readonly owner = computed(() => this.team()?.members.find((m) => m.role === "owner") ?? null);
  /** The owner can't leave while others remain (they'd leave the team without an owner). */
  readonly ownerMustHandOver = computed(
    () => this.isOwner() && (this.team()?.members.length ?? 0) > 1,
  );

  ngOnInit(): void {
    void this.load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && this.team()) void this.load(true);
    }, REFRESH_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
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
        forgetInvite(this.teamId);
      } else if (!quiet) {
        this.loadError.set(errorMessage(err));
      }
    }
  }

  sessionLink(s: TeamSessionDto): string[] {
    return ["/team", this.teamId, "session", s.id];
  }

  sessionHref(s: TeamSessionDto): string {
    return `/team/${this.teamId}/session/${s.id}`;
  }

  /** Join buttons are links (open in a new tab works); a plain click routes in the app. */
  join(event: MouseEvent, s: TeamSessionDto): void {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    void this.router.navigate(this.sessionLink(s));
  }

  async startSession(event?: Event): Promise<void> {
    event?.preventDefault();
    const name = this.sessionName().trim();
    if (!name || this.creatingSession()) return;
    this.creatingSession.set(true);
    this.actionError.set(null);
    try {
      const { session } = await this.api.createSession(this.teamId, name);
      this.sessionName.set("");
      await this.router.navigate(this.sessionLink(session));
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.creatingSession.set(false);
    }
  }

  confirmClose(s: TeamSessionDto): void {
    this.ask({
      title: "Close this session?",
      message: `Everyone in “${s.name}” will be disconnected. Anyone in the team can reopen it later.`,
      confirmLabel: "Close session",
      run: () =>
        this.act(`close:${s.id}`, async () => {
          await this.api.closeSession(this.teamId, s.id);
          await this.load(true);
        }),
    });
  }

  reopen(s: TeamSessionDto): Promise<void> {
    return this.act(`reopen:${s.id}`, async () => {
      await this.api.reopenSession(this.teamId, s.id);
      await this.load(true);
    });
  }

  confirmRegenerate(): void {
    const t = this.team();
    if (!t) return;
    const run = () =>
      this.act("invite", async () => {
        const invite = await this.api.regenerateInvite(this.teamId);
        rememberInvite(this.teamId, invite);
        this.invitePath.set(invite.path);
        this.team.set({ ...t, invite: { createdAt: invite.createdAt } });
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

  confirmMakeOwner(m: MemberDto): void {
    this.ask({
      title: `Make ${m.name} the owner?`,
      message:
        "They'll manage the team, its members and the invite link. You'll stay in the team as a member.",
      confirmLabel: "Make owner",
      run: () =>
        this.act(`owner:${m.userId}`, async () => {
          this.show(await this.api.makeOwner(this.teamId, m.userId));
          forgetInvite(this.teamId);
          this.invitePath.set(null);
        }),
    });
  }

  confirmRemove(m: MemberDto): void {
    this.ask({
      title: `Remove ${m.name}?`,
      message:
        "They'll be disconnected from the team's sessions. They can rejoin with the invite link.",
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
    if (!t || this.ownerMustHandOver()) return;
    const last = t.members.length === 1;
    this.ask({
      title: last ? "Leave and delete the team?" : `Leave ${t.name}?`,
      message: last
        ? "You're the only member, so leaving deletes the team and its sessions."
        : "You'll need the invite link to rejoin.",
      confirmLabel: last ? "Leave and delete" : "Leave team",
      run: () =>
        this.act("leave", async () => {
          await this.api.leaveTeam(this.teamId);
          forgetInvite(this.teamId);
          await this.router.navigateByUrl("/");
        }),
    });
  }

  confirmDelete(): void {
    const t = this.team();
    if (!t) return;
    this.ask({
      title: `Delete ${t.name}?`,
      message: "The team, its members list and all its sessions are deleted. This can't be undone.",
      confirmLabel: "Delete team",
      run: () =>
        this.act("delete", async () => {
          await this.api.deleteTeam(this.teamId);
          forgetInvite(this.teamId);
          await this.router.navigateByUrl("/");
        }),
    });
  }

  startRename(): void {
    this.renameDraft.set(this.team()?.name ?? "");
    this.renameError.set(null);
    this.renaming.set(true);
  }

  async rename(event?: Event): Promise<void> {
    event?.preventDefault();
    if (this.busy() === "rename") return;
    this.busy.set("rename");
    this.renameError.set(null);
    try {
      this.show(await this.api.renameTeam(this.teamId, this.renameDraft()));
      this.renaming.set(false);
    } catch (err) {
      this.renameError.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }

  async runPending(): Promise<void> {
    const pending = this.pending();
    this.pending.set(null);
    await pending?.run();
  }

  /** Only a dialog's own hide (not a nested element's) closes it. */
  onDialogHidden(event: Event, which: "confirm" | "rename"): void {
    if (event.target !== event.currentTarget) return;
    if (which === "confirm") this.pending.set(null);
    else this.renaming.set(false);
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
    this.invitePath.set(
      team.role === "owner" ? readInvite(team.id, team.invite?.createdAt ?? null) : null,
    );
  }
}
