// What the corner cards have already said on this device. Its own key, apart from the prefs: closing a card is not a
// preference anyone edits, and nothing else resets it. A closed update card is kept for this session only: an update
// left for later must show again when APX opens, or it is never seen.
import { createStore, useSlice } from "./createStore.ts";

type Closed = {
  discord: boolean;
  /** Stable launch ids, shared by strip and corner cards; model refreshes do not reset dismissal. */
  modelAnnouncements: string[];
  star: boolean;
  /** The version whose card was closed in this session: skipping one release is not a decision about the next. */
  update: string;
  /** "v1 is still running", closed for this session only. */
  v1: boolean;
  /** "Your disk is almost full", closed for this session only: it says so again next time while it lasts. */
  disk: boolean;
  /** "A new panel is ready" and "the core is older than the app", closed for this session only. */
  panel: boolean;
  core: boolean;
  /** The id of the single welcome film an earlier panel closed here; read once into `welcomeSeen`. */
  welcome: string;
  /** The welcome slides this device has seen (shell/welcomeFilm.ts keys); none kept yet until it closes one. */
  welcomeSeen: string[] | undefined;
};

const KEY = "apx.corner";

function load(): Closed {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Closed>;
    return {
      discord: raw.discord === true,
      modelAnnouncements: Array.isArray(raw.modelAnnouncements)
        ? [...new Set(raw.modelAnnouncements.filter((id): id is string => typeof id === "string"))]
        : [],
      star: raw.star === true,
      update: "",
      v1: false,
      disk: false,
      panel: false,
      core: false,
      welcome: typeof raw.welcome === "string" ? raw.welcome : "",
      welcomeSeen: Array.isArray(raw.welcomeSeen) ? raw.welcomeSeen.filter((k) => typeof k === "string") : undefined,
    };
  } catch {
    return {
      discord: false,
      modelAnnouncements: [],
      star: false,
      update: "",
      v1: false,
      disk: false,
      panel: false,
      core: false,
      welcome: "",
      welcomeSeen: undefined,
    };
  }
}

const store = createStore<Closed>(load());

export const useClosedCards = <T>(select: (s: Closed) => T): T => useSlice(store, select);

export function closeCard(patch: Partial<Closed>): void {
  store.set(patch);
  try {
    const { discord, star, welcome, welcomeSeen, modelAnnouncements } = store.get();
    localStorage.setItem(KEY, JSON.stringify({ discord, star, welcome, welcomeSeen, modelAnnouncements }));
  } catch {
    // Storage blocked: closed for this session only.
  }
}
