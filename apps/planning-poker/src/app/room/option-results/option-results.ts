import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  inject,
} from "@angular/core";
import { RoomService } from "../../services/room.service";
import { optionText } from "../../shared/kind";

/** Results per option: how many chose it and, unless the round is anonymous, who. */
@Component({
  selector: "app-option-results",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="wa-stack wa-gap-2xs">
      @for (row of rows(); track row.value) {
        <div class="option">
          <span class="option-label">{{ row.text }}</span>
          <span class="voters">{{ row.voters }}</span>
          <wa-tag variant="brand" appearance="filled" size="s">{{ row.count }}</wa-tag>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .option {
      display: flex;
      align-items: center;
      gap: var(--wa-space-s);
      padding: var(--wa-space-xs) var(--wa-space-m);
      background: var(--wa-color-surface-raised);
      border: 1px solid var(--wa-color-neutral-stroke-quiet);
      border-radius: var(--wa-border-radius-m);
    }

    .option-label {
      font-weight: 600;
    }

    .voters {
      flex: 1;
      text-align: end;
      font-size: 0.85rem;
      color: var(--wa-color-neutral-on-quiet);
    }
  `,
})
export class OptionResultsComponent {
  readonly room = inject(RoomService);

  readonly rows = computed(() => {
    const ballots = Object.entries(this.room.ballots());
    const names = new Map(this.room.uniquePlayers().map((p) => [p.peerId, p.name]));
    return this.room.options().map((option) => {
      const voters = ballots.filter(([, vote]) => vote === option.value).map(([peerId]) => peerId);
      return {
        value: option.value,
        text: optionText(option),
        count: voters.length,
        voters: this.room.anonymous() ? "" : voters.flatMap((id) => names.get(id) ?? []).join(", "),
      };
    });
  });
}
