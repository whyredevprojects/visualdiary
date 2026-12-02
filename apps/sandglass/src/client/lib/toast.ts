/**
 * Toasts are for things that happen away from the cursor ("Copied", a
 * test notification sent) and for the Now screen's Undo. Never for saves.
 * Uses the single <wa-toast> in main.tsx.
 */
export function showToast(message: string, icon?: string): void {
  const toast = document.querySelector("wa-toast");
  if (!toast) return;
  void toast.create(message, icon ? { duration: 4000, icon } : { duration: 4000 });
}

export interface ToastAction {
  label: string;
  /** Resolves when done (the toast closes); rejects with an Error to show its message. */
  run: () => Promise<void>;
  /** What to say when `run` rejects without an Error. */
  failure?: string;
}

/**
 * A toast with one small button (the Now screen's Undo). The button shows
 * a spinner while `run` is pending and closes the toast when it settles.
 */
export function showActionToast(
  message: string,
  options: { duration: number; icon?: string; action: ToastAction; className?: string },
): void {
  const toast = document.querySelector("wa-toast");
  if (!toast) return;
  const { duration, icon, action } = options;
  void toast
    .create(
      message,
      icon ? { duration, icon, variant: "neutral" } : { duration, variant: "neutral" },
    )
    .then((item) => {
      const button = document.createElement("wa-button");
      button.setAttribute("size", "s");
      button.setAttribute("appearance", "outlined");
      button.setAttribute("variant", "neutral");
      if (options.className) button.className = options.className;
      button.textContent = action.label;
      button.addEventListener(
        "click",
        () => {
          button.setAttribute("loading", "");
          action
            .run()
            .then(() => item.hide())
            .catch((error: unknown) => {
              button.removeAttribute("loading");
              const text =
                error instanceof Error ? error.message : (action.failure ?? "That didn't work.");
              void toast.create(text, { duration: 5000, icon: "circle-info" });
              void item.hide();
            });
        },
        { once: true },
      );
      item.append(" ", button);
    });
}
