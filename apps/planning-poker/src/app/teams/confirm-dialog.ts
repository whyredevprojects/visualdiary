import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  input,
  output,
} from "@angular/core";

/** A destructive or link-breaking action waiting for the confirm dialog. */
export interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  /** The confirm button's variant; destructive actions (the default) are `danger`. */
  variant?: "danger" | "brand";
  run: () => Promise<void>;
}

/** The team and room pages' confirm dialog: open while `confirm` is set. */
@Component({
  selector: "app-confirm-dialog",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <wa-dialog
      [label]="confirm()?.title ?? ''"
      [open]="!!confirm()"
      (wa-after-hide)="onHidden($event)"
    >
      <p>{{ confirm()?.message }}</p>
      <wa-button slot="footer" appearance="outlined" variant="neutral" (click)="cancelled.emit()">
        Cancel
      </wa-button>
      <wa-button
        slot="footer"
        [attr.variant]="confirm()?.variant ?? 'danger'"
        (click)="accepted.emit()"
      >
        {{ confirm()?.confirmLabel }}
      </wa-button>
    </wa-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    p {
      margin: 0;
    }
  `,
})
export class ConfirmDialogComponent {
  readonly confirm = input<PendingConfirm | null>(null);
  readonly accepted = output();
  readonly cancelled = output();

  /** Only the dialog's own hide (Escape, overlay) counts, not a nested element's. */
  onHidden(event: Event): void {
    if (event.target === event.currentTarget && this.confirm()) this.cancelled.emit();
  }
}
