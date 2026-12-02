import { ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, input } from "@angular/core";
import { RouterLink } from "@angular/router";

/** The frame of the sign-in and confirm pages: wordmark, a card with a title, an optional footer. */
@Component({
  selector: "app-auth-shell",
  imports: [RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="auth">
      <a routerLink="/" class="wordmark">Planning Poker</a>
      <main>
        <wa-card>
          <div class="wa-stack wa-gap-l">
            <h1>{{ heading() }}</h1>
            <ng-content />
          </div>
        </wa-card>
        <div class="footer"><ng-content select="[footer]" /></div>
      </main>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .auth {
      display: flex;
      flex-direction: column;
      align-items: center;
      min-height: 100vh;
      padding: var(--wa-space-xl) var(--wa-space-m);
      gap: var(--wa-space-xl);
    }
    .wordmark {
      font-size: 1.5rem;
      font-weight: 700;
      color: var(--wa-color-brand-fill-loud);
      text-decoration: none;
    }
    main {
      width: 100%;
      max-width: 420px;
    }
    wa-card {
      --spacing: var(--wa-space-xl);
      width: 100%;
    }
    h1 {
      font-size: var(--wa-font-size-xl);
      margin: 0;
      color: var(--wa-color-text-normal);
    }
    .footer {
      margin-top: var(--wa-space-m);
      text-align: center;
      font-size: var(--wa-font-size-s);
    }
  `,
})
export class AuthShellComponent {
  readonly heading = input.required<string>();
}
