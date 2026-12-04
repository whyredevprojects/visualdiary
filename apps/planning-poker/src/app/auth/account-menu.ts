import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  inject,
  signal,
} from "@angular/core";
import { Router } from "@angular/router";
import { inputValue } from "../shared/input-value";
import { ACCOUNT_NAME_MAX, AuthService } from "./auth.service";

/** The signed-in account: its name (editable: it's the name teammates see) and sign-out. */
@Component({
  selector: "app-account-menu",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (auth.user(); as user) {
      <wa-dropdown placement="bottom-end" (wa-select)="onSelect($event)">
        <wa-button slot="trigger" appearance="plain" variant="neutral" size="s" with-caret>
          <wa-icon slot="start" name="circle-user"></wa-icon>
          {{ user.name }}
        </wa-button>
        <h3>{{ user.email }}</h3>
        <wa-dropdown-item value="voting-types">
          <wa-icon slot="icon" name="layer-group"></wa-icon>
          My voting types
        </wa-dropdown-item>
        <wa-dropdown-item value="name">
          <wa-icon slot="icon" name="pen"></wa-icon>
          Change your name
        </wa-dropdown-item>
        <wa-dropdown-item value="sign-out">
          <wa-icon slot="icon" name="arrow-right-from-bracket"></wa-icon>
          Sign out
        </wa-dropdown-item>
      </wa-dropdown>

      <wa-dialog label="Your name" [open]="editing()" (wa-after-hide)="onDialogHidden($event)">
        <form class="wa-stack wa-gap-s" (submit)="save($event)">
          <wa-input
            label="Name"
            autocomplete="name"
            required
            [attr.maxlength]="maxLength"
            [value]="draft()"
            hint="Your teammates see this name in sessions. It's also your name in the other Desk Drawer apps."
            (input)="draft.set(inputValue($event))"
          ></wa-input>
          <p class="error" role="alert">{{ error() }}</p>
        </form>
        <wa-button slot="footer" appearance="outlined" variant="neutral" (click)="cancel()">
          Cancel
        </wa-button>
        <wa-button
          slot="footer"
          variant="brand"
          [loading]="saving()"
          (click)="save()"
        >
          Save
        </wa-button>
      </wa-dialog>
    }
    @if (signOutError()) {
      <p class="error" role="alert">{{ signOutError() }}</p>
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    :host {
      display: inline-flex;
      flex-direction: column;
      align-items: flex-end;
    }
    h3 {
      margin: 0;
      padding: var(--wa-space-xs) var(--wa-space-m);
      font-size: var(--wa-font-size-s);
      font-weight: normal;
      color: var(--wa-color-text-quiet);
    }
    .error {
      margin: 0;
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-danger-on-quiet);
    }
    .error:empty {
      display: none;
    }
  `,
})
export class AccountMenuComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly inputValue = inputValue;
  readonly maxLength = ACCOUNT_NAME_MAX;
  readonly editing = signal(false);
  readonly draft = signal("");
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  readonly signOutError = signal<string | null>(null);

  onSelect(event: Event): void {
    const value = (event as CustomEvent<{ item?: { value?: string } }>).detail?.item?.value;
    if (value === "voting-types") void this.router.navigateByUrl("/voting-types");
    else if (value === "name") this.startEditing();
    else if (value === "sign-out") void this.signOut();
  }

  startEditing(): void {
    this.draft.set(this.auth.user()?.name ?? "");
    this.error.set(null);
    this.editing.set(true);
  }

  cancel(): void {
    this.editing.set(false);
  }

  /** Only the dialog's own hide (not a nested element's) ends editing. */
  onDialogHidden(event: Event): void {
    if (event.target === event.currentTarget) this.editing.set(false);
  }

  async save(event?: Event): Promise<void> {
    event?.preventDefault();
    if (this.saving()) return;
    this.saving.set(true);
    const failed = await this.auth.updateName(this.draft());
    this.saving.set(false);
    if (failed) {
      this.error.set(failed);
      return;
    }
    this.editing.set(false);
  }

  async signOut(): Promise<void> {
    this.signOutError.set(null);
    const failed = await this.auth.signOut();
    if (failed) {
      this.signOutError.set(failed);
      return;
    }
    await this.router.navigateByUrl("/");
  }
}
