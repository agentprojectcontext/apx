import { useLayoutEffect, useRef } from "react";

/** The search's widest, and the widths from which it shows its word and then its shortcut. */
const SEARCH = { max: 320, icon: 30, word: 110, keys: 170 } as const;

/** What a row's visible children take, from the first one's left edge to the last one's right (gaps and margins
 * between them included), plus its padding. */
function used(el: Element | null): number {
  if (!el) return 0;
  const style = getComputedStyle(el);
  // A popup's focus guards (fixed, out of the row) are not controls the row lays out.
  const boxes = [...el.children]
    .filter((c) => !c.matches("[data-base-ui-focus-guard]") && getComputedStyle(c).position !== "fixed")
    .map((c) => c.getBoundingClientRect())
    .filter((b) => b.width > 0);
  if (!boxes.length) return 0;
  const span = Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left));
  return span + (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
}

/**
 * The search, with the history arrows, takes the room between the two sides: its icon alone, then its word, then its
 * shortcut, up to its widest. A phone keeps it on the window's centre, so there it takes what the wider side leaves.
 */
function fitSearch(bar: HTMLElement): void {
  const center = bar.querySelector(".topbar__center");
  if (!center) return;
  const style = getComputedStyle(bar);
  const nav = bar.querySelector(".topbar__nav")?.getBoundingClientRect().width ?? 0;
  const inner = Number.parseFloat(getComputedStyle(center).columnGap) || 0;
  let room: number;
  if (style.getPropertyValue("--topbar-centre").trim() === "window") {
    const side = Math.max(used(bar.querySelector(".topbar__left")), used(bar.querySelector(".topbar__right")));
    const gap = Number.parseFloat(style.columnGap) || 0;
    room = bar.clientWidth - 2 * (side + gap);
  } else {
    // The middle column is resolved in pixels: what the sides leave once they have settled.
    room = Number.parseFloat(style.gridTemplateColumns.split(" ")[1] ?? "") || 0;
  }
  room -= nav ? nav + inner : 0;
  const width = Math.max(SEARCH.icon, Math.min(SEARCH.max, Math.floor(room)));
  bar.style.setProperty("--topbar-search-w", `${width}px`);
  bar.dataset.search = width >= SEARCH.keys ? "full" : width >= SEARCH.word ? "word" : "icon";
}

/** Measure the actual controls, including late quota reports and desktop window insets. */
export function useTopbarFit() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    let frame = 0;
    /** The lightest density at which the row's controls fit with the search this wide, or none. */
    const settle = (bar: HTMLElement | null, search: number): boolean => {
      bar?.style.setProperty("--topbar-search-w", `${search}px`);
      const minimum = Number(getComputedStyle(row).getPropertyValue("--topbar-min-fit")) || 0;
      for (let density = minimum; density <= 5; density++) {
        row.dataset.fit = String(density);
        // The row is as wide as its controls when they fit, so its edge moves with each step.
        const left = row.getBoundingClientRect().left;
        const fits = ![...row.children].some((child) => {
          // Menu accessibility sentinels are not visible controls and must not change density on open.
          if (!child.matches("button, .topbar__activity, .topbar__usage")) return false;
          const bounds = child.getBoundingClientRect();
          return bounds.width > 0 && bounds.left < left;
        });
        if (fits) return true;
      }
      return false;
    };
    const fit = () => {
      const bar = row.parentElement;
      // The right side folds its extras before the search loses its word and shortcut; only when even its tightest
      // layout leaves no room for them does the search go down to its icon. A phone centres the search on the
      // window, so there it starts from its icon.
      const centred = bar && getComputedStyle(bar).getPropertyValue("--topbar-centre").trim() === "window";
      if (centred || !settle(bar, SEARCH.keys)) settle(bar, SEARCH.icon);
      if (bar) fitSearch(bar);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const sizes = new ResizeObserver(schedule);
    // The row is as wide as its controls: room that comes back (window controls gone, a narrower left side) shows in
    // its border or on the left, not in its content.
    sizes.observe(row, { box: "border-box" });
    const bar = row.parentElement;
    if (bar) sizes.observe(bar);
    const left = bar?.querySelector(".topbar__left");
    if (left) sizes.observe(left);
    window.addEventListener("resize", schedule);
    for (const child of row.children) sizes.observe(child);
    const content = new MutationObserver(schedule);
    content.observe(row, { childList: true, characterData: true, subtree: true });
    fit();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      sizes.disconnect();
      content.disconnect();
    };
  }, []);
  return ref;
}
