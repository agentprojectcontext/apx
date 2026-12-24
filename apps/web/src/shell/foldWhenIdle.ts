/** Seconds without use after which the unfolded menu folds by itself. */
export const FOLD_AFTER = 8;

type Clock = { setInterval(run: () => void, ms: number): unknown; clearInterval(id: never): void };

/** Calls `fold` once `busy` has said no for FOLD_AFTER seconds in a row. Returns what stops it. */
export function foldWhenIdle(busy: () => boolean, fold: () => void, clock: Clock = window): () => void {
  let idle = 0;
  const stop = () => clock.clearInterval(id as never);
  const id = clock.setInterval(() => {
    idle = busy() ? 0 : idle + 1;
    if (idle < FOLD_AFTER) return;
    stop();
    fold();
  }, 1000);
  return stop;
}

/** The pointer is over it, the keyboard is in it, a row is being dragged or one of its menus is open. A click leaves
 * focus behind on its button: that alone is not use. */
export const inUse = (el: Element | null | undefined): boolean =>
  !!el && (el.matches(":hover") || el.querySelector(":focus-visible, [data-popup-open], .is-dragging") !== null);
