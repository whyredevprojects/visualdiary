// The team page's Voting types (section 5 of docs/planning-poker/custom-kinds-ux.md): what the
// team's rooms offer. Every member sees the types that are on; owners and admins turn each on
// or off, built-in and saved alike (a saved type is first added by its creator).
import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { errorMessage, TeamApiService } from "../services/team-api.service";
import { canonicalText, checkCustomKind } from "../shared/custom-kind";
import type { ResolvedKind } from "../shared/kind";
import { LIMITS, type TeamKindSummaryDto, type TeamKindViewDto } from "../shared/team-api";
import { KindPreviewComponent } from "../voting-types/kind-preview";
import { copyText } from "./room-format";

/** The View dialog's content: the saved JSON and what a room would play. */
interface Viewing {
  summary: TeamKindSummaryDto;
  view: TeamKindViewDto | null;
  resolved: ResolvedKind | null;
  error: string | null;
}

@Component({
  selector: "app-team-kinds",
  imports: [RouterLink, KindPreviewComponent],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <wa-details>
      <span slot="summary" class="summary">Voting types ({{ shown().length }})</span>
      <ul class="rows">
        @for (k of shown(); track k.id) {
          <li>
            <div class="wa-stack wa-gap-3xs">
              <span class="name">
                {{ k.title }}
                @if (k.builtIn) {
                  <wa-badge variant="neutral" appearance="outlined">Built-in</wa-badge>
                } @else {
                  <wa-badge variant="brand" appearance="outlined">
                    Custom · by {{ k.createdByName ?? "a former member" }}
                  </wa-badge>
                }
                @if (!k.usable) {
                  <wa-badge variant="danger">Unavailable</wa-badge>
                }
              </span>
              @if (errors()[k.id]; as message) {
                <span class="error" role="alert">{{ message }}</span>
              }
            </div>
            <div class="wa-cluster wa-gap-s">
              @if (!k.builtIn) {
                <wa-button size="s" appearance="outlined" variant="neutral" (click)="view(k)">
                  View
                </wa-button>
              }
              @if (canManage()) {
                <wa-switch
                  [checked]="k.enabled"
                  [disabled]="busy() === k.id || (!k.enabled && !k.usable)"
                  [attr.aria-label]="(k.enabled ? 'Turn off ' : 'Turn on ') + k.title"
                  (change)="toggle(k, $any($event.target).checked)"
                ></wa-switch>
              }
            </div>
          </li>
        }
      </ul>
      <p class="meta">
        {{ customOn() }} of {{ limit }} voting types of the team's own on · Everyone in the team can
        pick these in any room.
      </p>
      @if (canManage()) {
        <div class="wa-cluster wa-gap-m">
          <a routerLink="/voting-types/new">Create a voting type</a>
          <a routerLink="/voting-types">My voting types →</a>
        </div>
      }
    </wa-details>

    <wa-dialog
      [label]="viewing()?.summary?.title ?? ''"
      [open]="viewing() !== null"
      (wa-after-hide)="onViewHidden($event)"
    >
      @if (viewing(); as v) {
        <div class="wa-stack wa-gap-m">
          <p class="meta">By {{ v.summary.createdByName ?? "a former member" }}</p>
          @if (v.error) {
            <p class="error" role="alert">{{ v.error }}</p>
          }
          @if (v.resolved; as resolved) {
            <app-kind-preview [kind]="resolved" />
          }
          @if (v.view) {
            <pre class="json">{{ json(v.view) }}</pre>
          }
        </div>
      }
      @if (viewing()?.view; as view) {
        <wa-button slot="footer" appearance="outlined" variant="neutral" (click)="copyJson(view)">
          Copy JSON
        </wa-button>
        <wa-button slot="footer" variant="brand" (click)="copyToMine(view)">
          Copy to my voting types
        </wa-button>
      }
    </wa-dialog>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .rows {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .rows li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--wa-space-m);
      padding: var(--wa-space-xs) 0;
    }
    .meta {
      margin: 0;
      color: var(--wa-color-text-quiet);
      font-size: var(--wa-font-size-s);
    }
    .error {
      margin: 0;
      color: var(--wa-color-danger-on-quiet);
      font-size: var(--wa-font-size-s);
    }
    .json {
      max-height: 16rem;
      overflow: auto;
      font-size: var(--wa-font-size-xs);
    }
  `,
})
export class TeamKindsComponent {
  private readonly api = inject(TeamApiService);
  private readonly router = inject(Router);

  readonly teamId = input.required<string>();
  readonly kinds = input.required<readonly TeamKindSummaryDto[]>();
  readonly canManage = input(false);
  /** A switch changed something: the page reloads the team. */
  readonly changed = output();

  readonly limit = LIMITS.kindsPerTeam;
  readonly busy = signal<string | null>(null);
  readonly errors = signal<Record<string, string>>({});
  readonly viewing = signal<Viewing | null>(null);
  /** Owners and admins see every row; members the types that are on. */
  readonly shown = computed(() =>
    this.canManage() ? this.kinds() : this.kinds().filter((k) => k.enabled),
  );
  readonly customOn = computed(() => this.kinds().filter((k) => !k.builtIn && k.enabled).length);

  async toggle(k: TeamKindSummaryDto, on: boolean): Promise<void> {
    this.busy.set(k.id);
    this.errors.update(({ [k.id]: _, ...rest }) => rest);
    try {
      await this.api.setTeamKind(this.teamId(), k.id, on);
    } catch (err) {
      this.errors.update((e) => ({ ...e, [k.id]: errorMessage(err) }));
    } finally {
      this.busy.set(null);
      this.changed.emit();
    }
  }

  async view(k: TeamKindSummaryDto): Promise<void> {
    this.viewing.set({ summary: k, view: null, resolved: null, error: null });
    try {
      const view = await this.api.teamKind(this.teamId(), k.id);
      const stages = view.stages.map((manifest, i) => ({
        id: `custom-${String(i + 1).padStart(20, "0")}`,
        manifest,
        updatedAt: 0,
      }));
      const check = checkCustomKind(view.manifest, view.id, view.updatedAt, stages);
      this.viewing.set({
        summary: k,
        view,
        resolved: check.problems ? null : check.resolved,
        error: check.problems ? check.problems.join(" ") : null,
      });
    } catch (err) {
      this.viewing.set({ summary: k, view: null, resolved: null, error: errorMessage(err) });
    }
  }

  json(view: TeamKindViewDto): string {
    return [view.manifest, ...view.stages].map(canonicalText).join("\n\n");
  }

  async copyJson(view: TeamKindViewDto): Promise<void> {
    await copyText(this.json(view));
  }

  copyToMine(view: TeamKindViewDto): void {
    this.viewing.set(null);
    void this.router.navigate(["/voting-types/new"], { state: { manifest: view.manifest } });
  }

  onViewHidden(event: Event): void {
    if (event.target === event.currentTarget) this.viewing.set(null);
  }
}
