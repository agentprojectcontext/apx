// Which tabs to close because nobody uses them: an open page keeps running (and taking memory) until it is closed.
import { BROWSER_TAB_IDLE_MIN } from "@apx/protocol/client";

/** How long a tab stays open off screen with no agent or owner using it. */
export const TAB_IDLE_MS = BROWSER_TAB_IDLE_MIN * 60_000;

export type IdleCandidate = {
  id: string;
  /** Last time an agent or the owner did something with it, or it was on screen. */
  used: number;
  /** Not to be closed: an agent's turn or call is using it, or the owner has it (taken over or handed to them). */
  locked: boolean;
};

/** The tabs unused for `idleMs` that are not on screen and not locked. */
export function idleTabs(
  tabs: readonly IdleCandidate[],
  now: number,
  onScreen: (id: string) => boolean,
  idleMs = TAB_IDLE_MS,
): string[] {
  return tabs.filter((t) => !t.locked && !onScreen(t.id) && now - t.used >= idleMs).map((t) => t.id);
}

/** The tab to close when another one has to open and there is no room: the one unused the longest, if any is free. */
export function longestIdle(tabs: readonly IdleCandidate[], onScreen: (id: string) => boolean): string | undefined {
  return tabs.filter((t) => !t.locked && !onScreen(t.id)).sort((a, b) => a.used - b.used)[0]?.id;
}
