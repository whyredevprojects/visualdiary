// The plugin kinds (apps/planning-poker/plugins/<id>/kind.json, collected into
// labs.generated.ts by scripts/check-plugins.ts). Loaded on first use, so they cost nothing
// until a room turns Labs on.
import { type ResolvedKind, resolveKind } from "../shared/kind";
import { DISABLED_KINDS } from "../shared/kind-room";

let loading: Promise<readonly ResolvedKind[]> | undefined;

/** Every plugin kind that isn't switched off, ready for a room to pick. */
export function loadLabKinds(): Promise<readonly ResolvedKind[]> {
  loading ??= import("./labs.generated").then(({ LABS }) => {
    const live = LABS.filter((kind) => !DISABLED_KINDS.includes(kind.id));
    // A kind that leads on to a switched-off one goes with it
    return live.flatMap((kind) => resolveKind(kind, (id) => live.find((k) => k.id === id)) ?? []);
  });
  return loading;
}
