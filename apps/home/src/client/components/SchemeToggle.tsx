import type WaRadioGroup from "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import { SCHEMES, type Scheme, useScheme } from "../lib/scheme";

/** Appearance: System · Light · Dark, a three-way segmented radio group. */
export function SchemeToggle() {
  const [scheme, setScheme] = useScheme();
  return (
    <wa-radio-group
      label="Appearance"
      orientation="horizontal"
      size="s"
      value={scheme}
      className="dd-scheme"
      onChange={(e) => setScheme(String((e.target as WaRadioGroup).value) as Scheme)}
    >
      {SCHEMES.map((s) => (
        <wa-radio key={s.value} value={s.value} appearance="button">
          <wa-icon name={s.icon}></wa-icon>
          <span>{s.label}</span>
        </wa-radio>
      ))}
    </wa-radio-group>
  );
}
