// Validation for the sign-in forms (the same rules as the other products' sign-in pages).

export const EMAIL_MAX = 254;

/** Trimmed, lower-cased address, or null when it doesn't look like one. */
export function normaliseEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/** Keeps only digits, at most 6 (what a pasted or typed code becomes). */
export const codeDigits = (raw: string): string => raw.replace(/\D/g, "").slice(0, 6);

export const isCode = (value: string): boolean => /^\d{6}$/.test(value);

export const INVALID_EMAIL = "Enter a valid email address";
export const INVALID_CODE = "Enter the 6-digit code from the email";

export const SHARED_ACCOUNT =
  "Use your Yehudar Development account, the same one as Sprint Diary, Tidemark and Sandglass.";

/** The value of an input event's target (`wa-input` and native inputs alike). */
export const inputValue = (event: Event): string =>
  (event.target as HTMLInputElement | null)?.value ?? "";
