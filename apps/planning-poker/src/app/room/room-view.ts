import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  effect,
  inject,
  input,
  signal,
} from "@angular/core";
import confetti from "canvas-confetti";
import { POINTS } from "../kinds/core";
import { loadPluginKinds } from "../kinds/registry";
import { RoomService } from "../services/room.service";
import type { ResolvedKind } from "../shared/kind";
import type { TeamKindsDto } from "../shared/team-api";
import { ActionBarComponent } from "./action-bar/action-bar";
import { BallotComponent } from "./ballot/ballot";
import { KindSettingsComponent } from "./kind-settings/kind-settings";
import { OptionResultsComponent } from "./option-results/option-results";
import { ParticipantsListComponent } from "./participants-list/participants-list";
import { SessionHeaderComponent } from "./session-header/session-header";
import { TimerComponent } from "./timer/timer";
import { VotingDeviationChartComponent } from "./voting-deviation-chart/voting-deviation-chart";
import { VotingHistoryComponent } from "./voting-history/voting-history";

/**
 * The room itself (header, kind picker, voting, participants, history), for whichever
 * room RoomService is connected to: a quick code room or a team session.
 */
@Component({
  selector: "app-room-view",
  imports: [
    SessionHeaderComponent,
    BallotComponent,
    KindSettingsComponent,
    OptionResultsComponent,
    ParticipantsListComponent,
    ActionBarComponent,
    VotingHistoryComponent,
    VotingDeviationChartComponent,
    TimerComponent,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="room-container wa-stack wa-gap-l">
      <app-session-header [heading]="heading()" [sessionLabel]="sessionLabel()" />

      <div class="kind-picker">
        <div class="kinds" role="radiogroup" aria-label="Voting type">
          @if (pointsShown()) {
            <wa-button
              size="s"
              [attr.variant]="playing(points) ? 'brand' : 'neutral'"
              [attr.appearance]="playing(points) ? 'filled' : 'outlined'"
              role="radio"
              [attr.aria-checked]="playing(points)"
              (click)="room.selectKind(points)"
            >
              {{ points.title }}
              @if (pointsRemoved()) {
                <wa-badge variant="neutral" pill>Removed</wa-badge>
              }
            </wa-button>
          }
          @for (kind of pluginKinds(); track kind.id) {
            <wa-button
              size="s"
              [attr.variant]="playing(kind) ? 'brand' : 'neutral'"
              [attr.appearance]="playing(kind) ? 'filled' : 'outlined'"
              role="radio"
              [attr.aria-checked]="playing(kind)"
              (click)="room.selectKind(kind)"
            >
              {{ kind.title }}
            </wa-button>
          }
          @for (saved of savedKinds(); track saved.kind.id) {
            <wa-button
              size="s"
              [attr.variant]="playing(saved.kind) ? 'brand' : 'neutral'"
              [attr.appearance]="playing(saved.kind) ? 'filled' : 'outlined'"
              role="radio"
              [attr.aria-checked]="playing(saved.kind)"
              [attr.title]="saved.hint"
              (click)="room.selectKind(saved.kind, saved.rev)"
            >
              {{ saved.label }}
              <wa-badge variant="brand" appearance="outlined" pill>Custom</wa-badge>
            </wa-button>
          }
          @if (removedKind(); as removed) {
            <wa-button
              size="s"
              [attr.variant]="playing(removed) ? 'brand' : 'neutral'"
              [attr.appearance]="playing(removed) ? 'filled' : 'outlined'"
              role="radio"
              [attr.aria-checked]="playing(removed)"
              title="Turned off for this team. It stays until the room picks another type."
              [attr.disabled]="''"
            >
              {{ removed.title }}
              <wa-badge variant="neutral" pill>Removed</wa-badge>
            </wa-button>
          }
        </div>
        @if (room.serverOutdated()) {
          <span class="hint" data-testid="server-outdated">
            Some voting types aren't available: the server is out of date.
          </span>
        }
      </div>

      <div class="wa-flank" style="align-items: center; gap: var(--wa-space-s)">
          <wa-input
            placeholder="Story name (optional)"
            [value]="room.storyName()"
            (input)="room.updateStoryName($any($event.target).value)"
            style="flex: 1"
          >
            <wa-icon slot="start" name="book"></wa-icon>
          </wa-input>
          @if (room.isObserver() && !room.kind().timer) {
            <wa-button
              slot="end"
              size="s"
              variant="neutral"
              [attr.appearance]="room.timerVisible() ? 'filled' : 'outlined'"
              (click)="room.toggleTimerVisible()"
            >
              <wa-icon slot="start" name="clock"></wa-icon>
              {{ room.timerVisible() ? 'Hide Timer' : 'Show Timer' }}
            </wa-button>
          }
        </div>

      @if (room.kind().timer; as timer) {
        @if (room.phase() === 'voting') {
          <app-timer
            data-testid="kind-timer"
            [endTime]="kindTimerEnd(timer.seconds)"
            [stoppedAt]="room.kindDeadline() === null ? 0 : null"
            [maxSeconds]="timer.seconds"
          >
            @if (room.ballotLocked()) {
              <div slot="end" class="wa-cluster wa-gap-s" style="align-items: center">
                <span class="hint">{{ timerHint() }}</span>
                <wa-button
                  size="s"
                  variant="brand"
                  appearance="filled"
                  data-testid="start-kind-timer"
                  [attr.disabled]="canStartTimer() ? null : ''"
                  (click)="room.startKindTimer()"
                >
                  <wa-icon slot="start" name="play"></wa-icon>
                  Start
                </wa-button>
              </div>
            }
          </app-timer>
        }
      } @else if (room.timerVisible() && (room.isObserver() || room.timerState() !== 'idle')) {
        <app-timer [isObserver]="room.isObserver()" />
      }

      @if (room.kind().settings) {
        <app-kind-settings />
      }
      @if (!room.isObserver()) {
        <app-ballot />
      }
      @if (
        room.kind().results.layout === 'per-option' &&
        (room.phase() === 'revealed' || room.kind().visibility === 'live')
      ) {
        <app-option-results />
      }
      <app-participants-list />
      <app-action-bar />
      <app-voting-history />
      <app-voting-deviation-chart />
    </div>

  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .kind-picker {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--wa-space-s);
    }

    .kinds {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--wa-space-s);
    }

    .hint {
      font-size: 0.85rem;
      color: var(--wa-color-neutral-on-quiet);
    }

    .room-container {
      max-width: 720px;
      margin: 0 auto;
      padding: var(--wa-space-2xl) var(--wa-space-xl);
    }
  `,
})
export class RoomViewComponent {
  readonly room = inject(RoomService);

  /** The header's title. */
  readonly heading = input("Planning Poker");
  /** What the header's copy-link button shows; defaults to the room code from the URL. */
  readonly sessionLabel = input<string | null>(null);
  /**
   * A team room: the picker offers exactly the voting types the team has on (`kindList`). A
   * quick room offers every built-in one (point voting and the plugin kinds) and the saved types
   * in `kindList`.
   */
  readonly team = input(false);
  /**
   * Team rooms: the team's list (`GET /teams/:id/kinds`), null while it loads. Quick rooms: the
   * signed-in person's saved types (`off` empty), or null.
   */
  readonly kindList = input<TeamKindsDto | null>(null);

  readonly points = POINTS;
  private readonly loadedPlugins = signal<readonly ResolvedKind[] | null>(null);
  private readonly off = computed(() => new Set(this.kindList()?.off ?? []));
  /**
   * The plugin kinds this room can pick: those not turned off (a quick room turns none off).
   * Team rooms offer none until the team's list loads too.
   */
  readonly pluginKinds = computed(() => {
    if (this.team() && !this.kindList()) return [];
    return (this.loadedPlugins() ?? []).filter((kind) => !this.off().has(kind.id));
  });
  /**
   * The saved types offered, by title. A button whose title another one in the picker shares
   * adds its creator's name.
   */
  readonly savedKinds = computed(() => {
    const saved = this.kindList()?.kinds ?? [];
    const titles = [
      POINTS.title,
      ...this.pluginKinds().map((k) => k.title),
      ...saved.map((k) => k.kind.title),
    ];
    return saved.map((entry) => {
      const by = entry.createdByName ?? "a former member";
      const shared = titles.filter((t) => t === entry.kind.title).length > 1;
      return {
        kind: entry.kind,
        rev: entry.rev,
        label: shared ? `${entry.kind.title} · ${by}` : entry.kind.title,
        hint: this.team() ? `By ${by} · only in this team` : `By ${by}`,
      };
    });
  });
  /**
   * Team rooms: nothing the team has on can be played (every type off, or the saved ones need
   * fixing), so point voting stays offered as the fallback.
   */
  private readonly nothingOn = computed(
    () =>
      this.team() &&
      this.kindList() !== null &&
      this.loadedPlugins() !== null &&
      this.off().has(POINTS.id) &&
      this.pluginKinds().length === 0 &&
      this.savedKinds().length === 0,
  );
  /** Team rooms: whether the team has point voting on. */
  private readonly pointsOn = computed(
    () => !this.team() || !this.off().has(POINTS.id) || this.nothingOn(),
  );
  /** The room plays point voting though the team turned it off: shown, marked Removed. */
  readonly pointsRemoved = computed(
    () => !this.pointsOn() && this.room.pickedKind().id === POINTS.id,
  );
  readonly pointsShown = computed(() => this.pointsOn() || this.pointsRemoved());
  /**
   * Team rooms: the picked kind once the team's list no longer offers it (turned off, deleted,
   * or needing fixing). The room keeps playing its copy until it picks another type.
   */
  readonly removedKind = computed(() => {
    const picked = this.room.pickedKind();
    if (!this.team() || !this.kindList() || this.loadedPlugins() === null || picked === POINTS) {
      return null;
    }
    const offered = [...this.pluginKinds(), ...this.savedKinds().map((k) => k.kind)];
    return offered.some((k) => k.id === picked.id) ? null : picked;
  });

  private confettiFired = false;

  /** The revealed round is one to celebrate (the kind says when: see `summarize`). */
  readonly hasConsensus = computed(
    () => this.room.phase() === "revealed" && this.room.summary().celebrate,
  );

  constructor() {
    effect(() => this.room.setKindList(this.kindList()?.kinds ?? []));
    // A team that turned point voting off: a room still on it, before anyone voted, moves to the
    // first type the team has on. Every client picks the same one, so their writes agree.
    effect(() => {
      if (!this.pointsRemoved()) return;
      if (this.room.phase() !== "voting" || Object.keys(this.room.votes()).length > 0) return;
      const [plugin] = this.pluginKinds();
      const [saved] = this.savedKinds();
      if (plugin) this.room.selectKind(plugin);
      else if (saved) this.room.selectKind(saved.kind, saved.rev);
    });
    loadPluginKinds().then(
      (kinds) => this.loadedPlugins.set(kinds),
      (err: unknown) => console.error("Failed to load the plugin voting types", err),
    );
    effect(() => {
      if (this.hasConsensus()) {
        if (!this.confettiFired) {
          this.confettiFired = true;
          this.fireConfetti();
        }
      } else {
        this.confettiFired = false;
      }
    });
  }

  /** Whether the room is voting with this kind. */
  playing(kind: ResolvedKind): boolean {
    return this.room.pickedKind().id === kind.id;
  }

  /**
   * A kind's countdown for TimerComponent's fixed mode: its end on this client's clock, or,
   * before anyone started it, `seconds` after 0 (shown frozen at 0, so it reads full length).
   */
  kindTimerEnd(seconds: number): number {
    const deadline = this.room.kindDeadline();
    return deadline === null ? seconds * 1000 : deadline - this.room.serverOffset();
  }

  /** The countdown can start: the round's form is filled in and the server is there. */
  readonly canStartTimer = computed(
    () => this.room.missingSettings().length === 0 && this.room.canAskServer(),
  );

  readonly timerHint = computed(() => {
    const missing = this.room.missingSettings();
    if (missing.length > 0) return `Fill in ${missing.join(", ")} to start.`;
    if (!this.room.canAskServer()) return "Connecting…";
    return "Voting opens when someone starts the timer.";
  });

  private fireConfetti(): void {
    const end = Date.now() + 3000;
    const frame = () => {
      confetti({
        particleCount: 5,
        angle: 55,
        spread: 80,
        origin: { x: 0, y: 1 },
        colors: ["#2563eb", "#16a34a", "#f59e0b"],
      });
      if (Date.now() < end) requestAnimationFrame(frame);
    };
    frame();
  }
}
