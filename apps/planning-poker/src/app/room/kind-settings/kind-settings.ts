import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, inject } from "@angular/core";
import { RoomService } from "../../services/room.service";
import type { SettingField } from "../../shared/kind";

type ListField = Extract<SettingField, { type: "list" }>;

/**
 * The form of the kind being played: what the room fills in for a round. Like the story name,
 * anyone can edit it, until the round is revealed or its kind's countdown starts.
 */
@Component({
  selector: "app-kind-settings",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="wa-stack wa-gap-s">
      @for (field of room.kind().settings; track field.key) {
        @if (field.type === 'checkbox') {
          <wa-checkbox
            [checked]="room.settings()[field.key] === true || undefined"
            [attr.disabled]="locked()"
            (change)="room.setSetting(field.key, $any($event.target).checked)"
            >{{ field.label }}</wa-checkbox
          >
        } @else if (field.type === 'list') {
          <div class="wa-stack wa-gap-2xs" role="group" [attr.aria-label]="field.label">
            <span class="list-label">{{ field.label }}</span>
            @for (i of slots(field); track i) {
              <wa-input
                size="s"
                [attr.placeholder]="field.label + ' ' + (i + 1)"
                [value]="items(field.key)[i] ?? ''"
                [attr.disabled]="locked()"
                (input)="setItem(field.key, i, $any($event.target).value)"
              ></wa-input>
            }
          </div>
        } @else {
          <wa-input
            [attr.type]="field.type"
            [attr.label]="field.label"
            [attr.placeholder]="field.placeholder ?? null"
            [value]="text(field.key)"
            [attr.disabled]="locked()"
            (input)="room.setSetting(field.key, $any($event.target).value)"
          ></wa-input>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .list-label {
      color: var(--wa-form-control-label-color);
      font-weight: var(--wa-form-control-label-font-weight);
    }
  `,
})
export class KindSettingsComponent {
  readonly room = inject(RoomService);

  /** The `disabled` attribute: the form is fixed once revealed or while the countdown runs. */
  locked(): "" | null {
    return this.room.settingsLocked() ? "" : null;
  }

  text(key: string): string {
    const value = this.room.settings()[key];
    return typeof value === "string" ? value : "";
  }

  items(key: string): readonly string[] {
    const value = this.room.settings()[key];
    return Array.isArray(value) ? value : [];
  }

  /** Indexes of the inputs to show: the filled ones and one more, within the field's bounds. */
  slots(field: ListField): number[] {
    const count = Math.min(field.max, Math.max(field.min, this.items(field.key).length + 1));
    return Array.from({ length: count }, (_, i) => i);
  }

  setItem(key: string, index: number, value: string): void {
    const items = [...this.items(key)];
    while (items.length < index) items.push("");
    items[index] = value;
    while (items.length > 0 && !items[items.length - 1]) items.pop();
    this.room.setSetting(key, items);
  }
}
