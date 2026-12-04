import { DatePipe, KeyValuePipe } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  inject,
  signal,
} from "@angular/core";
import { POINTS } from "../../kinds/core";
import { type HistoryEntry, RoomService } from "../../services/room.service";
import { summarize } from "../../shared/kind";
import { parseTicketUrl } from "../confidence-check/ticket-url";

@Component({
  selector: "app-voting-history",
  imports: [DatePipe, KeyValuePipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (room.resolvedHistory().length > 0) {
      <div class="wa-stack wa-gap-s">
        <h2>Voting History</h2>
        @for (entry of room.resolvedHistory(); track entry.timestamp) {
          <wa-card class="history-card">
            <div class="history-header">
              @if (editingTimestamp() === entry.timestamp) {
                <div class="wa-cluster wa-gap-xs" style="align-items: center">
                  <wa-input
                    class="story-name-input"
                    size="s"
                    [value]="editingValue()"
                    (input)="editingValue.set($any($event.target).value)"
                    (keydown.enter)="saveEdit(entry.timestamp)"
                    (keydown.escape)="cancelEdit()"
                  ></wa-input>
                  <wa-icon
                    name="check"
                    class="action-icon save"
                    (click)="saveEdit(entry.timestamp)"
                  ></wa-icon>
                  <wa-icon name="xmark" class="action-icon cancel" (click)="cancelEdit()"></wa-icon>
                </div>
              } @else {
                <div class="wa-cluster wa-gap-xs story-wrap" style="align-items: center">
                  <span class="story-name">{{ entry.story || 'Untitled' }}</span>
                  @if (ticket(entry.url); as t) {
                    <a
                      class="ticket-link"
                      [href]="t.href"
                      target="_blank"
                      rel="noopener noreferrer"
                      [title]="'Open ticket (' + t.host + ')'"
                    >
                      <wa-icon name="link"></wa-icon>
                    </a>
                  }
                  <wa-icon
                    name="pencil"
                    class="action-icon edit"
                    (click)="startEdit(entry.timestamp, entry.story || '')"
                  ></wa-icon>
                  <wa-icon
                    name="trash"
                    class="action-icon delete"
                    (click)="deleteEntry(entry.timestamp)"
                  ></wa-icon>
                </div>
              }
              <div class="meta" [class.kind]="!!entry.kindId">
                <span class="timestamp">{{ entry.timestamp | date: 'M/d/yyyy h:mm a' }}</span>
                @if (entry.kind === 'confidence') {
                  @if (entry.result === 'confident') {
                    <wa-tag variant="success" appearance="filled" size="s">Confident</wa-tag>
                  } @else {
                    <wa-tag variant="warning" appearance="filled" size="s">
                      Not confident (skipped)
                    </wa-tag>
                  }
                } @else if (entry.kindId) {
                  <span class="average">
                    {{ entry.line }}
                    @if (entry.outcome; as value) {
                      <wa-copy-button
                        [attr.value]="value"
                        copy-label="Copy result"
                        success-label="Copied!"
                      ></wa-copy-button>
                    }
                  </span>
                  <span class="timestamp">{{ entry.kindTitle }}</span>
                } @else {
                  <span class="average">
                    {{ calcAverage(entry.votes) }}
                    @if (averageValue(entry.votes); as value) {
                      <wa-copy-button
                        [attr.value]="value"
                        copy-label="Copy points"
                        success-label="Copied!"
                      ></wa-copy-button>
                    }
                  </span>
                }
              </div>
            </div>
            <wa-divider style="margin: var(--wa-space-s) 0"></wa-divider>
            @if (entry.kind === 'confidence') {
              <span class="check-summary">{{ checkSummary(entry) }}</span>
            } @else if (entry.anonymous) {
              <div class="wa-grid wa-gap-2xs" style="--min-column-size: 160px">
                @for (option of tally(entry); track option.text) {
                  <div class="vote-entry">
                    <span class="voter-name">{{ option.text }}</span>
                    <span class="vote-value">{{ option.count }}</span>
                  </div>
                }
              </div>
            } @else {
              <div class="wa-grid wa-gap-2xs" style="--min-column-size: 160px">
                @for (vote of entry.votes | keyvalue; track vote.key) {
                  <div class="vote-entry">
                    <span class="voter-name">{{ entry.players[vote.key] || 'Unknown' }}</span>
                    <span class="vote-value">{{ voteText(entry, vote.value) }}</span>
                  </div>
                }
              </div>
            }
          </wa-card>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    h2 {
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--wa-color-neutral-on-quiet);
      margin: 0;
    }

    .history-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: var(--wa-space-s);
    }

    .story-name {
      font-weight: 600;
      color: var(--wa-color-neutral-on-default);
      font-size: 1rem;
    }

    .action-icon {
      cursor: pointer;
      font-size: 0.8rem;
      transition:
        color 0.15s,
        opacity 0.15s;
    }

    .story-wrap .action-icon {
      opacity: 0;
    }

    .history-card:hover .story-wrap .action-icon {
      opacity: 1;
    }

    .action-icon.edit {
      color: var(--wa-color-neutral-on-quiet);
    }
    .action-icon.edit:hover {
      color: var(--wa-color-brand-fill-loud);
    }

    .action-icon.delete {
      color: var(--wa-color-neutral-on-quiet);
    }
    .action-icon.delete:hover {
      color: var(--wa-color-danger-fill-loud);
    }

    .action-icon.save {
      color: var(--wa-color-success-fill-loud);
    }

    .action-icon.cancel {
      color: var(--wa-color-neutral-on-quiet);
    }
    .action-icon.cancel:hover {
      color: var(--wa-color-danger-fill-loud);
    }

    .story-name-input {
      min-width: 160px;
    }

    .meta {
      text-align: right;
      flex-shrink: 0;
    }

    /* A kind's result line can be long: it wraps instead of widening the card */
    .meta.kind {
      flex-shrink: 1;
      min-width: 7.5rem;
    }

    .timestamp {
      display: block;
      color: var(--wa-color-neutral-on-quiet);
      font-size: 0.78rem;
    }

    .average {
      display: block;
      color: var(--wa-color-brand-fill-loud);
      font-weight: 700;
      font-size: 0.875rem;
    }

    .ticket-link {
      color: var(--wa-color-brand-fill-loud);
      font-size: 0.85rem;
    }

    .check-summary {
      font-size: 0.875rem;
      color: var(--wa-color-neutral-on-quiet);
    }

    .vote-entry {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: var(--wa-space-2xs) var(--wa-space-xs);
      background: var(--wa-color-surface-lowered);
      border-radius: var(--wa-border-radius-s);
      font-size: 0.875rem;
      gap: var(--wa-space-s);
    }

    .voter-name {
      color: var(--wa-color-neutral-on-quiet);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 30%;
    }

    /* A long answer wraps next to the name; a number never has to */
    .vote-value {
      font-weight: 700;
      color: var(--wa-color-brand-fill-loud);
      text-align: end;
    }
  `,
})
export class VotingHistoryComponent {
  readonly room = inject(RoomService);
  readonly editingTimestamp = signal<number | null>(null);
  readonly editingValue = signal("");

  startEdit(timestamp: number, story: string): void {
    this.editingTimestamp.set(timestamp);
    this.editingValue.set(story);
    setTimeout(() => {
      const waInput = document.querySelector<HTMLElement & { focus(): void }>(".story-name-input");
      waInput?.focus();
    });
  }

  saveEdit(timestamp: number): void {
    this.room.updateHistoryStory(timestamp, this.editingValue().trim());
    this.editingTimestamp.set(null);
  }

  cancelEdit(): void {
    this.editingTimestamp.set(null);
  }

  deleteEntry(timestamp: number): void {
    this.room.deleteHistoryEntry(timestamp);
  }

  readonly ticket = parseTicketUrl;

  /** e.g. "Checks: 2 · Not confident on check 1: Dana, Lee" (skipped: "Last check: Dana"). */
  checkSummary(entry: HistoryEntry): string {
    const attempts = entry.attempts ?? [];
    const parts = [`Checks: ${entry.checks ?? attempts.length}`];
    if (entry.result === "skipped") {
      const last = attempts[attempts.length - 1];
      if (last?.notConfident.length) parts.push(`Last check: ${last.notConfident.join(", ")}`);
    } else {
      for (const a of attempts) {
        if (a.notConfident.length) {
          parts.push(`Not confident on check ${a.check}: ${a.notConfident.join(", ")}`);
        }
      }
    }
    return parts.join("  ·  ");
  }

  /** A vote as the round showed it; point-voting rounds stored the text itself. */
  voteText(entry: HistoryEntry, vote: string): string {
    return entry.labels?.[vote] ?? vote;
  }

  /** An anonymous round: how many chose each option. */
  tally(entry: HistoryEntry): { text: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const vote of Object.values(entry.votes)) {
      const text = this.voteText(entry, vote);
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return Array.from(counts, ([text, count]) => ({ text, count }));
  }

  // Point-voting rounds store only the votes: they are summed up as point voting does today.

  averageValue(votes: Record<string, string>): string | null {
    return summarize(POINTS, {}, Object.values(votes)).outcome || null;
  }

  calcAverage(votes: Record<string, string>): string {
    return summarize(POINTS, {}, Object.values(votes)).line;
  }
}
