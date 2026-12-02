/**
 * The Undo toast (concept §3: every action shows Undo for 10 seconds; no
 * confirmation dialogs), on the app's single <wa-toast>.
 */

import { showActionToast } from "../../lib/toast";

export const UNDO_TOAST_MS = 10_000;

export function showUndoToast(message: string, icon: string, onUndo: () => Promise<void>): void {
  showActionToast(message, {
    duration: UNDO_TOAST_MS,
    icon,
    className: "sg-now-undo",
    action: { label: "Undo", run: onUndo, failure: "Couldn't undo that." },
  });
}
