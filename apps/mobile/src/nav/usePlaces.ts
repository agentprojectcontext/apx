import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { isNewChat } from "../chat/newChat";
import type { Thread } from "../hooks/useWorkspace";
import { type Place, type SectionId, sectionOf, sideOf } from "./places";

/** The sections last used on this phone, comma separated: the bar keeps them at hand. */
const LAST_SECTIONS = "apx.lastSection";
/** The chat last opened on this phone: the way back from any section, and where the center button's notes may go. */
const LAST_CHAT = "apx.lastChat";

/** Reads a remembered id once; `take` gets it only when nothing was picked meanwhile. */
function useRemembered(key: string, take: (value: string) => void) {
  const picked = useRef(false);
  const taking = useRef(take);
  useEffect(() => {
    void SecureStore.getItemAsync(key)
      .then((value) => value && !picked.current && taking.current(value))
      .catch(() => undefined);
  }, [key]);
  return useCallback(
    (value: string) => {
      picked.current = true;
      void SecureStore.setItemAsync(key, value).catch(() => undefined);
    },
    [key],
  );
}

type Slots = readonly [SectionId, SectionId];

/** Where the owner is, the side it came from, and the two sections the bar offers: the ones last used. */
export function usePlaces() {
  const [at, setAt] = useState<{ place: Place; from: -1 | 0 | 1 }>({ place: "chats", from: 0 });
  const [sections, setSections] = useState<Slots>(["tasks", "routines"]);
  /** Which of the two was used last: a new section takes the other's place, so neither jumps sides. */
  const last = useRef<SectionId>("tasks");
  const remember = useRemembered(LAST_SECTIONS, (value) => {
    const found = value.split(",").flatMap((id) => sectionOf(id)?.id ?? []);
    const [first, second] = found.length === 1 ? (["tasks", found[0]] as const) : found;
    if (!first || !second || first === second) return;
    last.current = second;
    setSections([first, second]);
  });
  const go = useCallback(
    (next: Place) => {
      setAt((now) => (now.place === next ? now : { place: next, from: sideOf(next, now.place) }));
      const found = sectionOf(next)?.id;
      if (!found) return;
      const old = last.current;
      last.current = found;
      if (sections.includes(found)) return;
      const slots: Slots = sections[0] === old ? [old, found] : [found, old];
      setSections(slots);
      remember(slots.join(","));
    },
    [sections, remember],
  );
  return { ...at, sections, go };
}

/** The chat last opened, while the list still has it. A new chat counts once its first message makes it. */
export function useLastChat(threads: readonly Thread[]) {
  const [id, setId] = useState<string>();
  const remember = useRemembered(LAST_CHAT, setId);
  const opened = useCallback(
    (thread: Thread) => {
      if (isNewChat(thread.id)) return;
      setId(thread.id);
      remember(thread.id);
    },
    [remember],
  );
  return { id, opened, thread: threads.find((thread) => thread.id === id && !thread.archived) };
}
