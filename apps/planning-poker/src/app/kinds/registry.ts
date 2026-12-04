// The plugin kinds (apps/planning-poker/plugins/<id>/kind.json, collected into
// plugins.generated.ts by scripts/check-plugins.ts). Loaded on first use (a room opening), so
// they stay out of the initial bundle.
import { type ResolvedKind, resolveKind } from "../shared/kind";
import { DISABLED_KINDS } from "../shared/kind-room";

let loading: Promise<readonly ResolvedKind[]> | undefined;

/** Every plugin kind that isn't switched off, ready for a room to pick. */
export function loadPluginKinds(): Promise<readonly ResolvedKind[]> {
  loading ??= import("./plugins.generated").then(({ PLUGIN_KINDS }) => {
    const live = PLUGIN_KINDS.filter((kind) => !DISABLED_KINDS.includes(kind.id));
    // A kind that leads on to a switched-off one goes with it
    return live.flatMap((kind) => resolveKind(kind, (id) => live.find((k) => k.id === id)) ?? []);
  });
  return loading;
}
