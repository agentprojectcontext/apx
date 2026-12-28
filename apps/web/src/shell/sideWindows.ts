import { createStore } from "../data/createStore.ts";

/** The widest floating window open (common/Drawer.tsx), for the shell to give it room beside the page. */
export const sideWindows = createStore<{ floatW: number }>({ floatW: 0 });

const open = new Map<object, number>();
const measure = () => sideWindows.set({ floatW: Math.max(0, ...open.values()) });

/** A floating window opened, wanting this width; what it returns closes it. */
export function floatWindow(width: number): () => void {
  const key = {};
  open.set(key, width);
  measure();
  return () => {
    open.delete(key);
    measure();
  };
}
