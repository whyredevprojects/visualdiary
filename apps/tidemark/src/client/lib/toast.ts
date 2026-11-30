/**
 * Toasts are for things that happen away from the cursor ("Exported", a
 * test nudge sent). Never for saves. Uses the single <wa-toast> in main.tsx.
 */
export function showToast(message: string, icon?: string): void {
  const toast = document.querySelector("wa-toast");
  if (!toast) return;
  void toast.create(message, icon ? { duration: 4000, icon } : { duration: 4000 });
}
