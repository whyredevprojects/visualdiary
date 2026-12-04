import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  input,
  output,
} from "@angular/core";
import type { TeamRoomDto } from "../shared/team-api";

export type RoomAction = "copy" | "rename" | "archive" | "unarchive" | "delete";

const ACTIONS: readonly string[] = ["copy", "rename", "archive", "unarchive", "delete"];

/**
 * A room's `⋯` menu, on the team page's rows and the room page: Copy link and Rename for
 * everyone (Rename on active rooms), Archive / Unarchive and Delete for the owner and admins
 * (hidden, not disabled, for members). The page carries out the action.
 */
@Component({
  selector: "app-room-menu",
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <wa-dropdown placement="bottom-end" (wa-select)="onSelect($event)">
      <wa-button
        slot="trigger"
        size="s"
        appearance="plain"
        variant="neutral"
        [attr.aria-label]="'More actions for ' + room().name"
      >
        <wa-icon name="ellipsis" label="More actions"></wa-icon>
      </wa-button>
      <wa-dropdown-item value="copy">
        <wa-icon slot="icon" name="link"></wa-icon>
        Copy link
      </wa-dropdown-item>
      @if (room().archivedAt === null) {
        <wa-dropdown-item value="rename">
          <wa-icon slot="icon" name="pen"></wa-icon>
          Rename
        </wa-dropdown-item>
      }
      @if (canManage()) {
        @if (room().archivedAt === null) {
          <wa-dropdown-item value="archive">
            <wa-icon slot="icon" name="box-archive"></wa-icon>
            Archive
          </wa-dropdown-item>
        } @else {
          <wa-dropdown-item value="unarchive">
            <wa-icon slot="icon" name="box-open"></wa-icon>
            Unarchive
          </wa-dropdown-item>
        }
        <wa-divider></wa-divider>
        <wa-dropdown-item value="delete" variant="danger">
          <wa-icon slot="icon" name="trash"></wa-icon>
          Delete
        </wa-dropdown-item>
      }
    </wa-dropdown>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class RoomMenuComponent {
  readonly room = input.required<TeamRoomDto>();
  readonly canManage = input(false);
  readonly action = output<RoomAction>();

  onSelect(event: Event): void {
    const value = (event as CustomEvent<{ item?: { value?: string } }>).detail?.item?.value;
    if (value && ACTIONS.includes(value)) this.action.emit(value as RoomAction);
  }
}
