import { useCallback, useRef, useSyncExternalStore } from "react";

type Patch<S> = Partial<S> | ((s: S) => Partial<S>);

export type Store<S> = {
  get: () => S;
  /** Merge a patch and tell every subscriber now. A patch that changes nothing tells no one. */
  set: (next: Patch<S>) => void;
  /**
   * Merge a patch now but tell subscribers once, on the next frame: a burst of live events renders once. Reads see
   * the new state at once; a `set` in between tells them of both.
   */
  setSoon: (next: Patch<S>) => void;
  subscribe: (fn: () => void) => () => void;
};

/** A hidden window paints no frames: subscribers that are not views (sounds, badges) still hear within this. */
const HIDDEN_FLUSH_MS = 100;

/** Minimal external store: shallow-merged updates, React reads it with useSyncExternalStore. */
export function createStore<S extends object>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<() => void>();
  let frame: number | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (fallback !== undefined) clearTimeout(fallback);
    frame = undefined;
    fallback = undefined;
  };
  const notify = () => {
    cancel();
    for (const l of listeners) l();
  };
  const merge = (next: Patch<S>): boolean => {
    const patch = typeof next === "function" ? next(state) : next;
    let changed = false;
    for (const key in patch) {
      if (!Object.is(patch[key], state[key])) {
        changed = true;
        break;
      }
    }
    if (changed) state = { ...state, ...patch };
    return changed;
  };
  return {
    get: () => state,
    set(next) {
      if (merge(next)) notify();
    },
    setSoon(next) {
      if (!merge(next) || fallback !== undefined) return;
      if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(notify);
      fallback = setTimeout(notify, HIDDEN_FLUSH_MS);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Subscribe to a slice. The selector must return a stable reference (a stored value, not a new array). */
export function useSlice<S extends object, T>(store: Store<S>, select: (s: S) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(store.get()),
  );
}

/**
 * A slice the selector builds anew (a filtered list): the previous one is kept while `same` says nothing changed, so
 * the component renders only when its own part of the store does.
 */
export function useSliceBy<S extends object, T>(
  store: Store<S>,
  select: (s: S) => T,
  same: (a: T, b: T) => boolean,
): T {
  const last = useRef<{ value: T } | undefined>(undefined);
  const read = useCallback(() => {
    const value = select(store.get());
    if (last.current && same(last.current.value, value)) return last.current.value;
    last.current = { value };
    return value;
  }, [store, select, same]);
  return useSyncExternalStore(store.subscribe, read, read);
}

/** Two lists hold the same items in the same order. */
export function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
}
