import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  effect,
  inject,
  input,
} from "@angular/core";
import confetti from "canvas-confetti";
import { type RoomMode, RoomService } from "../services/room.service";
import { ActionBarComponent } from "./action-bar/action-bar";
import { CardGridComponent } from "./card-grid/card-grid";
import { ConfidenceCheckComponent } from "./confidence-check/confidence-check";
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
    CardGridComponent,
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
        <div class="segmented" role="radiogroup" aria-label="Room mode">
          @for (m of modes; track m.value) {
            <wa-button
              size="s"
              [attr.variant]="room.mode() === m.value ? 'brand' : 'neutral'"
              [attr.appearance]="room.mode() === m.value ? 'filled' : 'outlined'"
              role="radio"
              [attr.aria-checked]="room.mode() === m.value"
              [attr.disabled]="
                room.checkPhase() === 'checking' || !room.canRequestChecks() ? '' : null
              "
              (click)="room.setMode(m.value)"
            >
              {{ m.label }}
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

        @if (!room.isObserver()) {
          <app-card-grid />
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

    .segmented {
      display: inline-flex;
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

  private confettiFired = false;

  readonly hasConsensus = computed(() => {
    const phase = this.room.phase();
    if (phase !== "revealed") return false;
    const votes = this.room.votes();
    const players = this.room.uniquePlayers();
    const observerIds = new Set(players.filter((p) => p.observer).map((p) => p.peerId));
    const voteValues = Object.entries(votes)
      .filter(([peerId]) => !observerIds.has(peerId))
      .map(([, v]) => v)
      .filter((v) => v !== "?");
    if (voteValues.length < 2) return false;
    return voteValues.every((v) => v === voteValues[0]);
  });

  constructor() {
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
