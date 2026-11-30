/** Step progress: small dots, the current one a short pill (not wa-stepper). */
export function StepDots({
  count,
  current,
  label = "Question",
}: {
  count: number;
  current: number;
  label?: string;
}) {
  if (count <= 1) return null;
  return (
    <div className="tm-dots">
      <span className="wa-visually-hidden">
        {label} {current + 1} of {count}
      </span>
      <span className="tm-dots-row" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: positional dots
            key={i}
            className={
              i < current
                ? "tm-dot tm-dot-done"
                : i === current
                  ? "tm-dot tm-dot-current"
                  : "tm-dot"
            }
          />
        ))}
      </span>
    </div>
  );
}
