// The kinds every room has. Each is a manifest in ./core, read the way a plugin kind's is.
import { checkManifest, type ResolvedKind, resolveKind } from "../shared/kind";
import points from "./core/points.json";

function coreKind(manifest: unknown): ResolvedKind {
  const checked = checkManifest(manifest);
  const kind = checked.problems ? null : resolveKind(checked.kind, () => undefined);
  if (!kind) throw new Error(`Broken core kind: ${checked.problems?.join("; ")}`);
  return kind;
}

/** Point voting: what a room plays unless it picked something else, as every older room does. */
export const POINTS = coreKind(points);
