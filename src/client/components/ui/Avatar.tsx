import { initials } from "../../lib/format";

/** Initials avatar. Neutral colours: identity is carried by the name next to it. */
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const dims = size === "sm" ? "size-6 text-[10px]" : "size-8 text-xs";
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-surface-3 font-semibold text-ink-2 ${dims}`}
    >
      {initials(name)}
    </span>
  );
}
