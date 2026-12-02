import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  inject,
  input,
} from "@angular/core";
import { RoomService } from "../../services/room.service";

@Component({
  selector: "app-session-header",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="wa-flank">
      <div class="wa-stack wa-gap-3xs">
        <h1>{{ heading() }}</h1>
        <button class="session-code-btn" (click)="copyLink()" title="Click to copy link">
          <wa-icon name="link"></wa-icon>
          Session: {{ label() }}
          @if (showCopied) {
            <wa-badge variant="success" appearance="filled" pill>Copied!</wa-badge>
          }
        </button>
      </div>
      <div slot="end" class="wa-cluster wa-gap-xs" style="align-items: center">
        <wa-icon name="users"></wa-icon>
        <span class="player-count">{{ room.onlineCount() }}</span>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    h1 {
      font-size: 1.75rem;
      font-weight: 700;
      margin: 0;
      color: var(--wa-color-brand-fill-loud);
    }

    .session-code-btn {
      display: inline-flex;
      align-items: center;
      gap: var(--wa-space-2xs);
      background: none;
      border: none;
      padding: 0;
      cursor: pointer;
      color: var(--wa-color-neutral-on-quiet);
      font-size: 0.9rem;
      font-family: inherit;
    }

    .session-code-btn:hover {
      color: var(--wa-color-brand-fill-loud);
    }

    .player-count {
      font-size: 1rem;
      font-weight: 600;
      color: var(--wa-color-neutral-on-quiet);
    }
  `,
})
export class SessionHeaderComponent {
  room = inject(RoomService);
  showCopied = false;

  readonly heading = input("Planning Poker");
  /** Shown on the copy-link button; defaults to the room code (the URL's last segment). */
  readonly sessionLabel = input<string | null>(null);

  roomCode = computed(() => {
    const url = window.location.pathname;
    return url.split("/").pop() ?? "";
  });
  readonly label = computed(() => this.sessionLabel() ?? this.roomCode());

  copyLink(): void {
    navigator.clipboard.writeText(window.location.href);
    this.showCopied = true;
    setTimeout(() => (this.showCopied = false), 2000);
  }
}
