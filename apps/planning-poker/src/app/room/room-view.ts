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
            @for (m of modes; track m.value) {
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
              @if (!promoted.includes(kind.id)) {
                <wa-badge variant="warning" pill>Labs</wa-badge>
              }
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

  readonly modes: { value: RoomMode; label: string }[] = [
    { value: "points", label: "Point voting" },
    { value: "confidence", label: "Confidence check" },
  ];

  readonly points = POINTS;
  readonly promoted = PROMOTED_KINDS;
  private readonly labKinds = signal<readonly ResolvedKind[]>([]);
  /** The plugin kinds this room can pick: all of them with Labs on, else the promoted ones. */
  readonly pluginKinds = computed(() =>
    this.labKinds().filter((kind) => this.room.labs() || PROMOTED_KINDS.includes(kind.id)),
  );

  private confettiFired = false;

  /** The revealed round is one to celebrate (the kind says when: see `summarize`). */
  readonly hasConsensus = computed(
    () => this.room.phase() === "revealed" && this.room.summary().celebrate,
  );

  constructor() {
    effect(() => {
      if (!this.room.labs() && PROMOTED_KINDS.length === 0) return;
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
