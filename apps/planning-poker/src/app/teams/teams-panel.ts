import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  inject,
  type OnInit,
  signal,
} from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { errorMessage, TeamApiService } from "../services/team-api.service";
import { plural } from "../shared/format";
import { inputValue } from "../shared/input-value";
import { LIMITS, type TeamSummaryDto } from "../shared/team-api";

/** The landing page's "Your teams": every team you're in, and a form to create one. */
@Component({
  selector: "app-teams-panel",
  imports: [RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <wa-card>
      <div class="wa-stack wa-gap-m">
        <h2>Your teams</h2>
        @if (loading()) {
          <wa-spinner aria-label="Loading your teams"></wa-spinner>
        } @else if (loadError()) {
          <p class="error" role="alert">
            {{ loadError() }}
            <wa-button size="s" appearance="plain" variant="brand" (click)="load()">
              Try again
            </wa-button>
          </p>
        } @else {
          <ul class="teams">
            @for (team of teams(); track team.id) {
              <li>
                <a [routerLink]="['/team', team.id]" class="team">
                  <span class="name">{{ team.name }}</span>
                  <span class="meta">
                    {{ plural(team.memberCount, "member") }}
                    @if (team.liveSessionCount > 0) {
                      · {{ team.liveSessionCount }} live
                    }
                  </span>
                  @if (team.role === "owner") {
                    <wa-badge variant="neutral" appearance="outlined">Owner</wa-badge>
                  } @else if (team.role === "admin") {
                    <wa-badge variant="neutral" appearance="outlined">Admin</wa-badge>
                  }
                  <wa-icon name="chevron-right" class="chevron"></wa-icon>
                </a>
              </li>
            } @empty {
              <li class="empty">
                No teams yet. Create one, then share its invite link with your team.
              </li>
            }
          </ul>
        }
        <form class="wa-cluster wa-gap-s create" novalidate (submit)="create($event)">
          <wa-input
            placeholder="New team name"
            aria-label="New team name"
            [attr.maxlength]="maxName"
            [value]="newName()"
            (input)="newName.set(inputValue($event))"
          ></wa-input>
          <wa-button
            type="submit"
            variant="neutral"
            appearance="outlined"
            [loading]="creating()"
            [disabled]="!newName().trim()"
          >
            <wa-icon slot="start" name="users"></wa-icon>
            Create team
          </wa-button>
        </form>
        @if (createError()) {
          <p class="error" role="alert">{{ createError() }}</p>
        }
      </div>
    </wa-card>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    wa-card {
      --spacing: var(--wa-space-xl);
      width: 100%;
    }
    h2 {
      margin: 0;
      font-size: var(--wa-font-size-l);
      color: var(--wa-color-text-normal);
    }
    .teams {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-2xs);
    }
    .team {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--wa-space-xs) var(--wa-space-s);
      padding: var(--wa-space-s) var(--wa-space-m);
      border-radius: var(--wa-border-radius-m);
      background: var(--wa-color-surface-lowered);
      color: inherit;
      text-decoration: none;
    }
    .team:hover,
    .team:focus-visible {
      background: var(--wa-color-brand-fill-quiet);
    }
    .name {
      font-weight: 600;
      color: var(--wa-color-text-normal);
    }
    .meta {
      font-size: var(--wa-font-size-s);
    }
    .chevron {
      margin-left: auto;
    }
    .empty {
      font-size: var(--wa-font-size-s);
    }
    .create wa-input {
      flex: 1;
      min-width: 12rem;
    }
    .error {
      margin: 0;
      font-size: var(--wa-font-size-s);
      color: var(--wa-color-danger-on-quiet);
    }
  `,
})
export class TeamsPanelComponent implements OnInit {
  private readonly api = inject(TeamApiService);
  private readonly router = inject(Router);

  readonly inputValue = inputValue;
  readonly plural = plural;
  readonly maxName = LIMITS.teamNameMax;

  readonly teams = signal<TeamSummaryDto[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly newName = signal("");
  readonly creating = signal(false);
  readonly createError = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.teams.set(await this.api.teams());
    } catch (err) {
      this.loadError.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  async create(event?: Event): Promise<void> {
    event?.preventDefault();
    const name = this.newName().trim();
    if (!name || this.creating()) return;
    this.creating.set(true);
    this.createError.set(null);
    try {
      const { team } = await this.api.createTeam(name);
      await this.router.navigate(["/team", team.id]);
    } catch (err) {
      this.createError.set(errorMessage(err));
    } finally {
      this.creating.set(false);
    }
  }
}
