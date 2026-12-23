import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { isNewChat } from "../chat/newChat";
import type { Thread } from "../hooks/useWorkspace";
import { type Place, type SectionId, sectionOf } from "./places";

/** The section last used on this phone: the bar keeps it beside More. */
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

/** Where the owner is, and the section the bar offers beside More. */
export function usePlaces() {
  const [place, setPlace] = useState<Place>("chats");
  const [section, setSection] = useState<SectionId>("tasks");
  const remember = useRemembered(LAST_SECTION, (value) => {
    const found = sectionOf(value);
    if (found) setSection(found.id);
  });
  const go = useCallback(
    (next: Place) => {
      setPlace(next);
      const found = sectionOf(next);
      if (!found) return;
      setSection(found.id);
      remember(found.id);
    },
    [remember],
  );
  return { place, section, go };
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
