import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, inject } from "@angular/core";
import { RoomService } from "../../services/room.service";

@Component({
  selector: "app-participants-list",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div>
      <h2>Participants</h2>
      <div class="wa-grid wa-gap-xs" style="--min-column-size: 200px">
        @for (player of room.uniquePlayers(); track player.peerId) {
          <div
            class="participant"
            [class.me]="player.peerId === room.myPeerId()"
            [class.voted]="statusClass(player.peerId) === 'voted'"
            [class.revealed]="statusClass(player.peerId) === 'revealed'"
            [class.offline]="player.offline"
          >
            <wa-avatar
              [initials]="initials(player.name)"
              shape="rounded"
              style="--size: 2rem"
            ></wa-avatar>
            <span class="name">{{ player.name }}</span>
            @if (player.offline) {
              <wa-tag variant="neutral" appearance="outlined" size="s" title="Left the session">
                Left
              </wa-tag>
            }
            <span class="status-badge">
              @if (player.observer) {
                <wa-tag variant="neutral" appearance="outlined" size="s">
                  <wa-icon name="eye-slash"></wa-icon> Observer
                </wa-tag>
              } @else if (room.mode() === 'confidence') {
                @switch (checkStatus(player.peerId)) {
                  @case ('checking') {
                    <wa-tag variant="neutral" appearance="outlined" size="s"> Checking… </wa-tag>
                  }
                  @case ('confident') {
                    <wa-tag variant="success" appearance="filled" size="s">
                      <wa-icon name="circle-check"></wa-icon> Confident
                    </wa-tag>
                  }
                  @case ('not-confident') {
                    <wa-tag variant="warning" appearance="filled" size="s"> Not confident </wa-tag>
                  }
                }
              } @else if (statusClass(player.peerId) === 'waiting') {
                <wa-tag variant="neutral" appearance="outlined" size="s">Waiting…</wa-tag>
              } @else if (statusClass(player.peerId) === 'voted') {
                <wa-tag variant="success" appearance="filled" size="s">
                  <wa-icon name="check"></wa-icon> Voted
                </wa-tag>
              } @else {
                <wa-tag
                  class="vote"
                  variant="brand"
                  appearance="filled"
                  size="s"
                  style="font-size: 1rem; font-weight: 700"
                >
                  {{ statusText(player.peerId) }}
                </wa-tag>
              }
            </span>
          </div>
        }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    h2 {
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--wa-color-neutral-on-quiet);
      margin: 0 0 var(--wa-space-s);
    }

    .participant {
      display: flex;
      align-items: center;
      gap: var(--wa-space-s);
      padding: var(--wa-space-s) var(--wa-space-m);
      background: var(--wa-color-surface-raised);
      border-radius: var(--wa-border-radius-m);
      border: 1px solid var(--wa-color-neutral-stroke-quiet);
      transition:
        border-color 0.15s,
        background 0.15s;
    }

    .participant.me {
      border-color: var(--wa-color-brand-stroke-loud);
      background: var(--wa-color-brand-fill-quiet);
    }

    .participant.voted {
      border-color: var(--wa-color-success-stroke-loud);
      background: var(--wa-color-success-fill-normal);
    }

    .participant.revealed {
      border-color: var(--wa-color-brand-stroke-loud);
    }

    .participant.offline {
      opacity: 0.6;
    }

    .name {
      flex: 1;
      font-weight: 500;
      color: var(--wa-color-neutral-on-default);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* A long answer wraps inside its tag and leaves the name its room */
    .status-badge {
      max-width: 65%;
    }

    .vote {
      height: auto;
      min-height: calc(var(--wa-form-control-height) * 0.8);
      padding-block: 0.25em;
      line-height: 1.3;
      white-space: normal;
      text-align: end;
    }
  `,
})
export class ParticipantsListComponent {
  readonly room = inject(RoomService);

  initials(name: string): string {
    return name
      .split(" ")
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }

  /** The player's vote as text, for when it shows (see `statusClass`). */
  statusText(peerId: string): string {
    const vote = this.room.ballots()[peerId];
    if (vote == null || this.room.anonymous()) return "–";
    return this.room.labels()[vote] ?? vote;
  }

  /**
   * Confidence-mode tag. Nothing is shown per person while checking (anonymous), and people
   * who joined during a pause get no tag.
   */
  checkStatus(peerId: string): "checking" | "confident" | "not-confident" | null {
    const outcome = this.room.checkOutcome();
    switch (this.room.checkPhase()) {
      case "checking":
        return "checking";
      case "confident":
      case "paused":
        if (outcome?.notConfident[peerId]) return "not-confident";
        if (outcome?.confident.includes(peerId)) return "confident";
        return null;
      default:
        return null;
    }
  }

  /**
   * `revealed` shows the player's vote: once the round is revealed or, for a kind with live
   * votes, as soon as it is cast. An anonymous round only ever shows who voted.
   */
  statusClass(peerId: string): string {
    if (this.room.mode() === "confidence") return "none";
    const voted = this.room.ballots()[peerId] != null;
    if (this.room.phase() === "revealed") {
      return voted && this.room.anonymous() ? "voted" : "revealed";
    }
    if (!voted) return "waiting";
    return this.room.kind().visibility === "live" ? "revealed" : "voted";
  }
}
