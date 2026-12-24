import { createStore } from "../data/createStore.ts";

/**
 * What stands beside the page, for the shell to give it room: the widest floating window open (common/Drawer.tsx) and
 * the task whose work is open as a pane (tasks/TaskLog.tsx).
 */
export const sideWindows = createStore<{ floatW: number; work: { task: string; stage?: string } | undefined }>({
  floatW: 0,
  work: undefined,
});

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

/** Closes a task's work, if it is the one open. */
export const closeWork = (task: string) => {
  if (sideWindows.get().work?.task === task) sideWindows.set({ work: undefined });
};
