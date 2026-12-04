import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  effect,
  inject,
  input,
  type OnDestroy,
  output,
  untracked,
} from "@angular/core";
import { AuthService } from "../auth/auth.service";
import { RoomViewComponent } from "../room/room-view";
import { type RoomEnd, RoomService } from "../services/room.service";
import type { TeamKindsDto } from "../shared/team-api";

/**
 * Why the session's channel let this client go: a final close code from the server (`closed`,
 * `removed`, `unauthorized`), or `refused` after RECHECK_AFTER_FAILURES failed attempts in a
 * row (the Worker refused the upgrade: ended a moment ago, or access lost). The room page asks
 * the API (or the lobby) what happened.
 */
export type SessionTrouble = RoomEnd | "refused";

/** Failed connection attempts after which the page is asked to check why. */
export const RECHECK_AFTER_FAILURES = 2;

/**
 * A live team session: the poker table (RoomViewComponent) connected to the session's channel
 * with the account's name. The room page decides when it's shown; this view only connects while
 * it is, and reports when the server lets it go.
 */
@Component({
  selector: "app-team-session-view",
  imports: [RoomViewComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `<app-room-view
    [heading]="heading()"
    [sessionLabel]="sessionLabel()"
    [team]="true"
    [kindList]="kindList()"
  />`,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class TeamSessionViewComponent implements OnDestroy {
  readonly room = inject(RoomService);
  private readonly auth = inject(AuthService);

  /** The session channel to connect to (`t-{sessionId}`). */
  readonly channel = input.required<string>();
  /** The room's name. */
  readonly heading = input("Planning Poker");
  /** The session's name. */
  readonly sessionLabel = input<string | null>(null);
  /** The team's voting types for the picker (`GET /teams/:id/kinds`), null while loading. */
  readonly kindList = input<TeamKindsDto | null>(null);

  readonly trouble = output<SessionTrouble>();

  constructor() {
    effect(() => {
      const channel = this.channel();
      untracked(() => this.room.connectTo(channel, this.auth.user()?.name ?? "Teammate"));
    });
    effect(() => {
      const end = this.room.ended();
      if (end) untracked(() => this.trouble.emit(end));
    });
    effect(() => {
      const failures = this.room.failedAttempts();
      if (failures > 0 && failures % RECHECK_AFTER_FAILURES === 0) {
        untracked(() => this.trouble.emit("refused"));
      }
    });
  }

  ngOnDestroy(): void {
    this.room.disconnect();
  }
}

/**
 * Moves focus to the session view's heading (after the joining transition). A DOM query, not
 * `viewChild` + `ElementRef`: those pull Angular core code into the initial bundle.
 */
export function focusSessionHeading(
  host: ParentNode | null = document.querySelector("app-team-session-view"),
): void {
  const heading = host?.querySelector<HTMLElement>("h1");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}
