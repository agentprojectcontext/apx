import { useLayoutEffect, useRef } from "react";

/** The tightest step the styles know (topbar.css). */
const TIGHTEST = 4;

/** Folds the bar's controls step by step (`data-fit`) until they fit, measuring the actual ones: quotas arrive late. */
export function useTopbarFit() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    let frame = 0;
    const fits = () => {
      const left = row.getBoundingClientRect().left;
      return ![...row.children].some((child) => {
        // A popup's focus guards are not controls the row lays out.
        if (child.matches("[data-base-ui-focus-guard]") || getComputedStyle(child).position === "fixed") return false;
        const box = child.getBoundingClientRect();
        return box.width > 0 && box.left < left - 0.5;
      });
    };
    const fit = () => {
      for (let step = 0; step <= TIGHTEST; step++) {
        row.dataset.fit = String(step);
        if (fits()) return;
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const sizes = new ResizeObserver(schedule);
    // The row too: room given back by its own padding changes no control's size.
    sizes.observe(row);
    if (row.parentElement) sizes.observe(row.parentElement);
    for (const child of row.children) sizes.observe(child);
    const content = new MutationObserver(schedule);
    content.observe(row, { childList: true, characterData: true, subtree: true });
    fit();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      content.disconnect();
    };
  }, []);
  return ref;
}
