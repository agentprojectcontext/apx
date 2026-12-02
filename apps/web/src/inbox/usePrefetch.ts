import { useEffect, useRef } from "react";
import { prefetchThread } from "../data/actions.ts";

/** Resting this long on a row means the owner is about to open it; passing over a list does not read every chat. */
const REST_MS = 150;

/** Pointer handlers that start reading a chat before its row is clicked: on press, or after resting on it. */
export function usePrefetch(threadId: string) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );
  return {
    onPointerEnter: () => {
      stop();
      timer.current = setTimeout(() => prefetchThread(threadId), REST_MS);
    },
    onPointerLeave: stop,
    onPointerDown: () => {
      stop();
      prefetchThread(threadId);
    },
  };
}
