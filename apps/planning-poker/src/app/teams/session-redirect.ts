import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  inject,
  type OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { AuthService } from "../auth/auth.service";
import { errorMessage, isNotFound, TeamApiService } from "../services/team-api.service";

/**
 * Old session links, /team/{teamId}/session/{sessionId}: replaced by the session's room. A
 * live session goes to the room (which shows it); an ended one to the room with
 * `?session={id}`, which highlights it in the history.
 */
@Component({
  selector: "app-session-redirect",
  imports: [RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <div class="notice">
      @if (state() === "loading") {
        <wa-spinner aria-label="Opening the session"></wa-spinner>
      } @else {
        <wa-card>
          <div class="wa-stack wa-gap-m">
            @if (state() === "not-found") {
              <h1>Session not found</h1>
              <p>This session doesn't exist any more, or you're not a member of its team.</p>
            } @else {
              <h1>Couldn't open the session</h1>
              <p role="alert">{{ error() }}</p>
            }
            <div class="wa-cluster wa-gap-s">
              @if (state() === "error") {
                <wa-button variant="brand" (click)="go()">Try again</wa-button>
              }
              <wa-button variant="neutral" appearance="outlined" [routerLink]="['/team', teamId]">
                Go to the team
              </wa-button>
            </div>
          </div>
        </wa-card>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .notice {
      max-width: 480px;
      margin: var(--wa-space-2xl) auto;
      padding: 0 var(--wa-space-m);
      text-align: center;
    }
    h1 {
      margin: 0;
      font-size: var(--wa-font-size-xl);
    }
    p {
      margin: 0;
    }
    .wa-cluster {
      justify-content: center;
    }
  `,
})
export class SessionRedirectComponent implements OnInit {
  private readonly api = inject(TeamApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly teamId = this.route.snapshot.paramMap.get("teamId") ?? "";
  readonly sessionId = this.route.snapshot.paramMap.get("sessionId") ?? "";
  readonly state = signal<"loading" | "not-found" | "error">("loading");
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.go();
  }

  async go(): Promise<void> {
    this.state.set("loading");
    try {
      const { room, session } = await this.api.session(this.teamId, this.sessionId);
      await this.router.navigate(["/team", this.teamId, "room", room.id], {
        replaceUrl: true,
        ...(session.closedAt === null ? {} : { queryParams: { session: session.id } }),
      });
    } catch (err) {
      if (isNotFound(err)) {
        this.state.set("not-found");
      } else if (this.auth.status() === "signed-out") {
        this.auth.signIn(this.router.url);
      } else {
        this.error.set(errorMessage(err));
        this.state.set("error");
      }
    }
  }
}
