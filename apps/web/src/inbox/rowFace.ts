import { usePrefs } from "../data/prefs.ts";

const SLIM = { size: 22, slot: 24 };
const BIG = { size: 32, slot: 36 };

/** How big a row's face or icon is in the Inbox, and the column it is centered in (`--row-face` in inbox.css). */
export const useRowFace = (): { size: number; slot: number } => usePrefs((s) => (s.inboxSlim ? SLIM : BIG));
