/**
 * The Desk Drawer mark (design.md §4.7): an open drawer seen from the front,
 * four tabs showing, one per tool. Same art as public/favicon.svg. Always
 * decorative here; the text next to it names it.
 */
export function Mark({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      className={className ? `dd-mark ${className}` : "dd-mark"}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="64" height="64" rx="14" fill="#1f1b16" />
      <rect x="14" y="20" width="7" height="14" rx="2" fill="#4f46e5" />
      <rect x="24" y="16" width="7" height="18" rx="2" fill="#487a5a" />
      <rect x="33" y="22" width="7" height="12" rx="2" fill="#f86505" />
      <rect x="43" y="18" width="7" height="16" rx="2" fill="#1f9e8c" />
      <rect x="9" y="30" width="46" height="22" rx="4" fill="#f6f1e7" />
      <rect x="25" y="39" width="14" height="4" rx="2" fill="#b5832a" />
    </svg>
  );
}

/**
 * The monochrome mark (footer, print): no plate, outlines in currentColor.
 * The tabs are open at the bottom so their outlines stop at the drawer front
 * instead of crossing it.
 */
export function MarkMono({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      className={className ? `dd-mark-mono ${className}` : "dd-mark-mono"}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinejoin="round"
    >
      <path d="M14 30V22a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v8" />
      <path d="M24 30V18a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v12" />
      <path d="M33 30v-6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v6" />
      <path d="M43 30V20a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v10" />
      <rect x="9" y="30" width="46" height="22" rx="4" />
      <rect x="25" y="39" width="14" height="4" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}
