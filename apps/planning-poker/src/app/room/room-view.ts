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
import { loadLabKinds } from "../kinds/registry";
import { type RoomMode, RoomService } from "../services/room.service";
import type { ResolvedKind } from "../shared/kind";
import { PROMOTED_KINDS } from "../shared/kind-room";
import type { TeamKindsDto } from "../shared/team-api";
import { ActionBarComponent } from "./action-bar/action-bar";
import { BallotComponent } from "./ballot/ballot";
import { ConfidenceCheckComponent } from "./confidence-check/confidence-check";
import { KindSettingsComponent } from "./kind-settings/kind-settings";
import { OptionResultsComponent } from "./option-results/option-results";
import { ParticipantsListComponent } from "./participants-list/participants-list";
import { SessionHeaderComponent } from "./session-header/session-header";
import { TimerComponent } from "./timer/timer";
import { VotingDeviationChartComponent } from "./voting-deviation-chart/voting-deviation-chart";
import { VotingHistoryComponent } from "./voting-history/voting-history";

/**
 * The room itself (header, voting or confidence check, participants, history), for whichever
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
    ConfidenceCheckComponent,
  ],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="room-container wa-stack wa-gap-l">
      <app-session-header [heading]="heading()" [sessionLabel]="sessionLabel()" />

      <div class="mode-switch">
        <div class="kinds" role="radiogroup" aria-label="Room mode">
          <div class="segmented">
            @for (m of shownModes(); track m.value) {
              <wa-button
                size="s"
                [attr.variant]="playing(m.value) ? 'brand' : 'neutral'"
                [attr.appearance]="playing(m.value) ? 'filled' : 'outlined'"
                role="radio"
                [attr.aria-checked]="playing(m.value)"
                [attr.disabled]="
                  room.checkPhase() === 'checking' || !room.canRequestChecks() ? '' : null
                "
                (click)="m.value === 'points' ? room.selectKind(points) : room.setMode(m.value)"
              >
                {{ m.label }}
                @if (m.value === 'points' && pointsRemoved()) {
                  <wa-badge variant="neutral" pill>Removed</wa-badge>
                }
              </wa-button>
            }
          </div>
          @for (kind of pluginKinds(); track kind.id) {
            <wa-button
              size="s"
              [attr.variant]="playing(kind) ? 'brand' : 'neutral'"
              [attr.appearance]="playing(kind) ? 'filled' : 'outlined'"
              role="radio"
              [attr.aria-checked]="playing(kind)"
              [attr.disabled]="
                room.checkPhase() === 'checking' ||
                (room.mode() === 'confidence' && !room.canRequestChecks())
                  ? ''
                  : null
              "
              (click)="room.selectKind(kind)"
            >
              {{ kind.title }}
              @if (!team() && !promoted.includes(kind.id)) {
                <wa-badge variant="warning" pill>Labs</wa-badge>
              }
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
              [attr.disabled]="
                room.checkPhase() === 'checking' ||
                (room.mode() === 'confidence' && !room.canRequestChecks())
                  ? ''
                  : null
              "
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
          <span class="mode-hint" data-testid="server-outdated">
            Confidence checks aren't available: the server is out of date.
          </span>
        } @else if (room.checkPhase() === 'checking') {
          <span class="mode-hint">Finish or cancel this check to change mode</span>
        }
        @if (!team()) {
        <wa-button
          class="labs-toggle"
          size="s"
          variant="neutral"
          [attr.appearance]="room.labs() ? 'filled' : 'plain'"
          [attr.aria-pressed]="room.labs()"
          title="Voting types that are still being tried out"
          (click)="room.toggleLabs()"
        >
          <wa-icon slot="start" name="flask"></wa-icon>
          Labs
        </wa-button>
        }
      </div>

      @if (room.mode() === 'confidence') {
        <app-confidence-check />
      } @else {
        <div class="wa-flank" style="align-items: center; gap: var(--wa-space-s)">
          <wa-input
            placeholder="Story name (optional)"
            [value]="room.storyName()"
            (input)="room.updateStoryName($any($event.target).value)"
            style="flex: 1"
          >
            <wa-icon slot="start" name="book"></wa-icon>
          </wa-input>
          @if (room.isObserver()) {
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

        @if (room.timerVisible() && (room.isObserver() || room.timerState() !== 'idle')) {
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
      }
      <app-participants-list />
      <app-action-bar />
      <app-voting-history />
      @if (room.mode() !== 'confidence') {
        <app-voting-deviation-chart />
      }
    </div>

  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .mode-switch {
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

    .segmented {
      display: inline-flex;
    }

    .labs-toggle {
      margin-inline-start: auto;
    }

    .segmented wa-button:first-child::part(base) {
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }

    .segmented wa-button:last-child::part(base) {
      border-top-left-radius: 0;
      border-bottom-left-radius: 0;
    }

    .mode-hint {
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
   * A team room: the picker offers exactly the voting types the team has on (`kindList`), with
   * no Labs toggle. A quick room offers point voting, the confidence check, Labs behind its
   * toggle, and the saved types in `kindList`.
   */
  readonly team = input(false);
  /**
   * Team rooms: the team's list (`GET /teams/:id/kinds`), null while it loads. Quick rooms: the
   * signed-in person's saved types (`off` empty), or null.
   */
  readonly kindList = input<TeamKindsDto | null>(null);

  readonly modes: { value: RoomMode; label: string }[] = [
    { value: "points", label: "Point voting" },
    { value: "confidence", label: "Confidence check" },
  ];

  readonly points = POINTS;
  readonly promoted = PROMOTED_KINDS;
  private readonly labKinds = signal<readonly ResolvedKind[] | null>(null);
  private readonly off = computed(() => new Set(this.kindList()?.off ?? []));
  /**
   * The plugin kinds this room can pick. Team rooms: those the team has on (none until both lists
   * load). Quick rooms: all of them with Labs on, else the promoted ones.
   */
  readonly pluginKinds = computed(() => {
    const labs = this.labKinds() ?? [];
    if (this.team()) {
      return this.kindList() ? labs.filter((kind) => !this.off().has(kind.id)) : [];
    }
    return labs.filter((kind) => this.room.labs() || PROMOTED_KINDS.includes(kind.id));
  });
  /**
   * The saved types offered, by title. A button whose title another one in the picker shares
   * adds its creator's name.
   */
  readonly savedKinds = computed(() => {
    const saved = this.kindList()?.kinds ?? [];
    const titles = [
      ...this.modes.map((m) => m.label),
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
      this.labKinds() !== null &&
      this.off().has(POINTS.id) &&
      this.pluginKinds().length === 0 &&
      this.savedKinds().length === 0,
  );
  /** Team rooms: whether the team has point voting (or the confidence check) on. */
  private readonly modeOn = (mode: RoomMode): boolean =>
    !this.team() || !this.off().has(mode) || (mode === "points" && this.nothingOn());
  /** The room plays point voting though the team turned it off: shown, marked Removed. */
  readonly pointsRemoved = computed(
    () => !this.modeOn("points") && this.room.pickedKind().id === POINTS.id,
  );
  readonly shownModes = computed(() =>
    this.modes.filter(
      (m) => this.modeOn(m.value) || (m.value === "points" && this.pointsRemoved()),
    ),
  );
  /**
   * Team rooms: the picked kind once the team's list no longer offers it (turned off, deleted,
   * or needing fixing). The room keeps playing its copy until it picks another type.
   */
  readonly removedKind = computed(() => {
    const picked = this.room.pickedKind();
    if (!this.team() || !this.kindList() || this.labKinds() === null || picked === POINTS) {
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
      if (!this.pointsRemoved() || this.room.mode() !== "points") return;
      if (this.room.phase() !== "voting" || Object.keys(this.room.votes()).length > 0) return;
      const [plugin] = this.pluginKinds();
      const [saved] = this.savedKinds();
      if (plugin) this.room.selectKind(plugin);
      else if (saved) this.room.selectKind(saved.kind, saved.rev);
    });
    effect(() => {
      if (!this.team() && !this.room.labs() && PROMOTED_KINDS.length === 0) return;
      loadLabKinds().then(
        (kinds) => this.labKinds.set(kinds),
        (err: unknown) => console.error("Failed to load the Labs voting types", err),
      );
    });
    // Confidence check: celebrate only when we watched the check finish, not on load/join
    let lastCheckPhase = this.room.checkPhase();
    effect(() => {
      const phase = this.room.checkPhase();
      if (phase === "confident" && lastCheckPhase === "checking") this.fireConfetti();
      lastCheckPhase = phase;
    });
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

  /** Whether the room is in this mode or, in point-voting mode, voting with this kind. */
  playing(what: RoomMode | ResolvedKind): boolean {
    if (what === "confidence") return this.room.mode() === "confidence";
    const kind = what === "points" ? POINTS : what;
    return this.room.mode() === "points" && this.room.pickedKind().id === kind.id;
  }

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
