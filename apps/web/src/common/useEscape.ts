import { type RefObject, useEffect, useRef } from "react";

/** Escape inside an open menu, list or dialog closes that first; only a bare Escape closes a side window. */
const POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const OPEN_POPUP = '[role="dialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]';

/** A bare Escape closes this side window. `first`: before any other one open, which then stays. */
export function useEscape(self: RefObject<HTMLElement | null>, onEscape: () => void, first = false) {
  const act = useRef(onEscape);
  act.current = onEscape;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      // A dialog the window itself sits in (a full-screen editor) is not a popup over it.
      const popup = target?.closest(POPUP);
      if ((popup && !popup.contains(self.current)) || document.querySelector(OPEN_POPUP)) return;
      if (first) e.preventDefault();
      act.current();
    };
    window.addEventListener("keydown", onKey, first);
    return () => window.removeEventListener("keydown", onKey, first);
  }, [self, first]);
}
