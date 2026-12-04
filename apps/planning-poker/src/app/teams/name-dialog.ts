import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  effect,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { inputValue } from "../shared/input-value";

/** A one-field dialog for naming things (new room, rename room, rename team). */
@Component({
  selector: "app-name-dialog",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <wa-dialog [label]="label()" [open]="open()" (wa-after-hide)="onHidden($event)">
      <form class="wa-stack wa-gap-s" novalidate (submit)="submit($event)">
        <wa-input
          autofocus
          required
          [label]="fieldLabel()"
          [placeholder]="placeholder()"
          [attr.maxlength]="maxlength()"
          [value]="draft()"
          (input)="draft.set(inputValue($event))"
        ></wa-input>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
      </form>
      <wa-button slot="footer" appearance="outlined" variant="neutral" (click)="closed.emit()">
        Cancel
      </wa-button>
      <wa-button
        slot="footer"
        variant="brand"
        [loading]="busy()"
        [disabled]="!draft().trim()"
        (click)="submit()"
      >
        {{ submitLabel() }}
      </wa-button>
    </wa-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .error {
      margin: 0;
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-danger-on-quiet);
    }
  `,
})
export class NameDialogComponent {
  readonly inputValue = inputValue;

  readonly open = input(false);
  readonly label = input.required<string>();
  readonly fieldLabel = input.required<string>();
  readonly placeholder = input("");
  /** The field's value each time the dialog opens. */
  readonly value = input("");
  readonly maxlength = input<number | null>(null);
  readonly submitLabel = input("Save");
  readonly busy = input(false);
  readonly error = input<string | null>(null);

  /** The trimmed name, when it isn't empty. */
  readonly submitted = output<string>();
  readonly closed = output();

  readonly draft = signal("");

  constructor() {
    effect(() => {
      if (this.open()) {
        const value = this.value();
        untracked(() => this.draft.set(value));
      }
    });
  }

  submit(event?: Event): void {
    event?.preventDefault();
    const name = this.draft().trim();
    if (name && !this.busy()) this.submitted.emit(name);
  }

  onHidden(event: Event): void {
    if (event.target === event.currentTarget && this.open()) this.closed.emit();
  }
}
