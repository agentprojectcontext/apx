// What the switch of every project to one agent shows the owner now, the same on every app (DECISIONS.md#d-322).
import type { HatsSwitch } from "./project-hats.ts";

export type HatsState = { due: string[]; switch?: HatsSwitch | undefined };

/** `ask`: it waits for their yes. `going`: how it goes. `done`: how it ended, until they read it. */
export function hatsStep({ due, switch: last }: HatsState): "ask" | "going" | "done" | undefined {
  if (due.length) return "ask";
  if (!last || last.seen || last.state === "stopped") return undefined;
  // What waits for the owner or for work under way does not hold the summary back.
  const left = last.projects.some((p) => p.state === "waiting" && !p.waits);
  return last.state === "copying" || (last.state === "going" && left) ? "going" : "done";
}
