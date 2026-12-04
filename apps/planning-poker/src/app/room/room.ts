import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  Injector,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { RoomService } from "../services/room.service";
import { normaliseRoomCode, type TeamKindsDto } from "../shared/team-api";
import { RoomViewComponent } from "./room-view";

/** An anonymous quick room (/room/:code): asks for a display name, then shows the room. */
@Component({
  selector: "app-room",
  imports: [RoomViewComponent, RouterLink],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (invalidCode()) {
      <div class="name-prompt-overlay">
        <wa-card style="width: 100%; max-width: 420px" data-testid="invalid-code">
          <div class="wa-stack wa-gap-m">
            <h1>Planning Poker</h1>
            <wa-callout variant="danger">
              <wa-icon slot="icon" name="circle-exclamation"></wa-icon>
              That isn't a room code. Room codes are 6 letters or digits, like ABC123.
            </wa-callout>
            <wa-button variant="brand" appearance="filled" style="width: 100%" routerLink="/">
              Back to start
            </wa-button>
          </div>
        </wa-card>
      </div>
    } @else if (awaitingName()) {
      <div class="name-prompt-overlay">
        <wa-card style="width: 100%; max-width: 420px">
          <div class="wa-stack wa-gap-m">
            <div class="wa-stack wa-gap-xs">
              <h1>Planning Poker</h1>
              <p class="subtitle">Enter your name to join the room</p>
            </div>
            <wa-input
              label="Your Name"
              placeholder="Enter your name"
              [value]="pendingName"
              (input)="pendingName = $any($event.target).value"
              (keydown.enter)="submitName()"
              autofocus
            ></wa-input>
            <wa-button
              variant="brand"
              appearance="filled"
              style="width: 100%"
              [attr.disabled]="!pendingName.trim() ? '' : null"
              (click)="submitName()"
            >
              Join Room
            </wa-button>
          </div>
        </wa-card>
      </div>
    } @else {
      <app-room-view [kindList]="kindList()" />
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .name-prompt-overlay {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: var(--wa-space-2xl);
    }

    h1 {
      font-size: 2.5rem;
      font-weight: 700;
      margin: 0;
      color: var(--wa-color-brand-fill-loud);
    }

    .subtitle {
      color: var(--wa-color-neutral-on-quiet);
      margin: 0;
      font-size: 1.1rem;
    }

    wa-card {
      --spacing: var(--wa-space-xl);
    }
  `,
})
export class RoomComponent implements OnInit, OnDestroy {
  readonly room = inject(RoomService);
  private route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  /** A signed-in person's saved types for the picker; null for everyone else. */
  readonly kindList = signal<TeamKindsDto | null>(null);

  awaitingName = signal(false);
  /** The link's code can't be a room (the Worker would refuse it): say so instead of retrying. */
  invalidCode = signal(false);
  pendingName = "";
  private roomCode = "";

  ngOnInit(): void {
    const code = normaliseRoomCode(this.route.snapshot.paramMap.get("code") ?? "");
    if (code === null) {
      this.invalidCode.set(true);
      return;
    }
    this.roomCode = code;
    import("./quick-kinds")
      .then(({ loadQuickKinds }) => loadQuickKinds(this.injector))
      .then(
        (list) => this.kindList.set(list),
        () => undefined,
      );
    const name = localStorage.getItem("pp-name");
    if (!name) {
      this.awaitingName.set(true);
      return;
    }
    this.room.connect(this.roomCode, name);
  }

  submitName(): void {
    const name = this.pendingName.trim();
    if (!name || this.invalidCode()) return;
    localStorage.setItem("pp-name", name);
    this.awaitingName.set(false);
    this.room.connect(this.roomCode, name);
  }

  ngOnDestroy(): void {
    this.room.disconnect();
  }
}
