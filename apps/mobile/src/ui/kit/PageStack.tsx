import { useCallback, useRef, useState } from "react";

/** A page opened over a place. */
export type StackPage<P> = P & { key: string };

let next = 0;

/**
 * The pages opened over a place, like a chat app's: each covers the one under it, which stays as it was (scrolled where
 * it was) until back closes the one on top.
 */
export function usePageStack<P extends object>() {
  const [pages, setPages] = useState<Array<StackPage<P>>>([]);
  const push = useCallback((page: P) => setPages((list) => [...list, { ...page, key: `p${next++}` }]), []);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  /** Back from the top page; false when there was none to leave. */
  const back = useCallback(() => {
    const top = pagesRef.current.at(-1);
    if (!top) return false;
    setPages((list) => list.filter((page) => page.key !== top.key));
    return true;
  }, []);
  /** The top page becomes another, in place (a new chat once it is made). */
  const replace = useCallback(
    (page: P) =>
      setPages((list) => {
        const top = list.at(-1);
        return top ? [...list.slice(0, -1), { ...page, key: top.key }] : [{ ...page, key: `p${next++}` }];
      }),
    [],
  );
  const clear = useCallback(() => setPages([]), []);
  return { pages, top: pages.at(-1), push, back, replace, clear };
}
