// How the owner uses APX: simple (an assistant for their day, without projects) or advanced (projects and a team).
// Saved in the core so every panel shows the same and the super-agent knows which one the owner sees.
import type { PanelMode } from "@apx/protocol";
import type { Store } from "./store.ts";

const KEY = "panel_mode";

/** Simple until the setup or the owner says advanced; a store in use from before keeps its whole panel (a migration). */
export const panelMode = (store: Store): PanelMode => (store.settings.get(KEY) === "advanced" ? "advanced" : "simple");

export function setPanelMode(store: Store, mode: PanelMode): PanelMode {
  store.settings.set(KEY, mode);
  return mode;
}
