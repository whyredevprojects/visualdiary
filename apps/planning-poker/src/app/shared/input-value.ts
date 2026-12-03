/** The value of an input event's target (`wa-input` and native inputs alike). */
export const inputValue = (event: Event): string =>
  (event.target as HTMLInputElement | null)?.value ?? "";
