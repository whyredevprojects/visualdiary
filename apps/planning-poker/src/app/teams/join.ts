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
import { AuthShellComponent } from "../auth/auth-shell";
import { errorMessage, isNotFound, TeamApiService } from "../services/team-api.service";
import { plural } from "../shared/format";
import type { InvitePreviewDto } from "../shared/team-api";

/**
 * An invite link, /join/{token}. Opening it only previews the team (link scanners open links);
 * "Join team" joins. Signed-out visitors are sent to sign in first and come back here.
 */
@Component({
  selector: "app-join-team",
  imports: [AuthShellComponent, RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <app-auth-shell [heading]="preview() ? 'Join ' + preview()?.teamName : 'Join a team'">
      @if (invalid()) {
        <wa-callout variant="warning">
          <wa-icon slot="icon" name="link-slash"></wa-icon>
          This invite link doesn't work any more. Ask the team's owner for a new one.
        </wa-callout>
      } @else if (error(); as message) {
        <p class="message" role="alert">{{ message }}</p>
        <wa-button variant="neutral" appearance="outlined" (click)="load()">Try again</wa-button>
      } @else if (preview(); as p) {
        @if (p.alreadyMember) {
          <p class="message">You're already a member of {{ p.teamName }}.</p>
          <wa-button variant="brand" size="l" class="full" [routerLink]="['/team', p.teamId]">
            Open the team
          </wa-button>
        } @else {
          <p class="message">
            {{ plural(p.memberCount, "member") }}. You'll join as
            <strong>{{ auth.user()?.name }}</strong> and see the team's sessions.
          </p>
          <wa-button variant="brand" size="l" class="full" [loading]="joining()" (click)="join()">
            <wa-icon slot="start" name="user-plus"></wa-icon>
            Join team
          </wa-button>
        }
      } @else {
        <wa-spinner aria-label="Checking the invite"></wa-spinner>
      }
      <p footer><a routerLink="/">Back to Planning Poker</a></p>
    </app-auth-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .message {
      margin: 0;
    }
    .full {
      width: 100%;
    }
  `,
})
export class JoinTeamComponent implements OnInit {
  readonly auth = inject(AuthService);
  private readonly api = inject(TeamApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly plural = plural;
  private readonly token = this.route.snapshot.paramMap.get("token") ?? "";

  readonly preview = signal<InvitePreviewDto | null>(null);
  readonly invalid = signal(false);
  readonly error = signal<string | null>(null);
  readonly joining = signal(false);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.error.set(null);
    try {
      this.preview.set(await this.api.previewInvite(this.token));
    } catch (err) {
      if (isNotFound(err)) this.invalid.set(true);
      else this.error.set(errorMessage(err));
    }
  }

  async join(): Promise<void> {
    if (this.joining()) return;
    this.joining.set(true);
    try {
      const { teamId } = await this.api.acceptInvite(this.token);
      await this.router.navigate(["/team", teamId], { replaceUrl: true });
    } catch (err) {
      if (isNotFound(err)) this.invalid.set(true);
      else this.error.set(errorMessage(err));
    } finally {
      this.joining.set(false);
    }
  }
}
