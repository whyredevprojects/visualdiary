// Set by public/theme-init.js before first paint.
interface Window {
  ddSetScheme?: (pref: "light" | "dark" | null) => void;
  ddGetScheme?: () => "light" | "dark" | null;
}
