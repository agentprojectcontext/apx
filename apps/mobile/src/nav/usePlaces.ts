import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { isNewChat } from "../chat/newChat";
import type { Thread } from "../hooks/useWorkspace";
import { type Place, type SectionId, sectionOf, sideOf } from "./places";

/** The section last used on this phone. */
const LAST_SECTION = "apx.lastSection";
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

/** Where the owner is, the side it came from, and the section last used: the bar keeps it at hand. */
export function usePlaces() {
  const [at, setAt] = useState<{ place: Place; from: -1 | 0 | 1 }>({ place: "chats", from: 0 });
  const [section, setSection] = useState<SectionId>("tasks");
  // Older versions kept two, comma separated.
  const remember = useRemembered(LAST_SECTION, (value) => {
    const found = value.split(",").flatMap((id) => sectionOf(id)?.id ?? []);
    const [last] = found.slice(-1);
    if (last) setSection(last);
  });
  const go = useCallback(
    (next: Place) => {
      setAt((now) => (now.place === next ? now : { place: next, from: sideOf(next, now.place) }));
      const found = sectionOf(next)?.id;
      if (!found) return;
      setSection(found);
      remember(found);
    },
    [remember],
  );
  return { ...at, section, go };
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
