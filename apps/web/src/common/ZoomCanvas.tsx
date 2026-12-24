import { IconButton, Icons } from "@apx/ui";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useT } from "../i18n/index.ts";

const ZOOMS = [0.35, 0.5, 0.65, 0.8, 1, 1.15] as const;

/** Below this the second lines are too small to read and give their room to the names. */
const FAR = 0.75;

/**
 * The dotted paper a drawing of cards and curves sits on: it scrolls, starts fitted to the width when the drawing is
 * wider, and zooms. With `whole` it shows the drawing entire, and keeps doing so until the owner zooms; then pinching
 * and dragging the paper move around it. The team's chart and the map of agents.
 */
export function ZoomCanvas({
  width,
  height,
  whole = false,
  children,
}: {
  width: number;
  height: number;
  whole?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [fitted, setFitted] = useState(false);
  /** Zoomed by the owner: the drawing stays as they left it. */
  const own = useRef(false);
  /** The point of the drawing to keep still while it zooms, and where it is in the window. */
  const hold = useRef<{ x: number; y: number; left: number; top: number }>(undefined);
  const least = whole ? 0.15 : ZOOMS[0];
  /** The scroller's inside, so fitting never leaves a scrollbar. */
  const fitting = () => {
    const el = scroller.current;
    const tall = whole && el ? el.clientHeight / height : 1;
    return Math.max(least, Math.min(1, (el?.clientWidth || width) / width, tall));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: fitted once, to the first drawing; the owner zooms from there.
  useLayoutEffect(() => {
    if (whole || fitted || !scroller.current) return;
    setZoom(fitting());
    setFitted(true);
  }, [width, fitted]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fitted again when the drawing or its room changes.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!whole || !el) return;
    const fit = () => {
      if (!own.current) setZoom(fitting());
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [whole, width, height]);

  const zoomTo = (next: number, left?: number, top?: number) => {
    const el = scroller.current;
    const sizer = el?.firstElementChild;
    if (el && sizer) {
      const box = el.getBoundingClientRect();
      const paper = sizer.getBoundingClientRect();
      const at = { left: left ?? box.left + box.width / 2, top: top ?? box.top + box.height / 2 };
      hold.current = { x: (at.left - paper.left) / zoom, y: (at.top - paper.top) / zoom, ...at };
    }
    own.current = true;
    setZoom(next);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    const paper = el?.firstElementChild?.getBoundingClientRect();
    const h = hold.current;
    hold.current = undefined;
    if (!el || !paper || !h) return;
    el.scrollLeft += paper.left + h.x * zoom - h.left;
    el.scrollTop += paper.top + h.y * zoom - h.top;
  }, [zoom]);
  // Pinching a trackpad arrives as a wheel with Ctrl; React's own wheel handler cannot stop the page's zoom.
  const pinch = useRef((_e: WheelEvent) => {});
  pinch.current = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomTo(
      Math.max(least, Math.min(ZOOMS[ZOOMS.length - 1] ?? 1, zoom * Math.exp(-e.deltaY / 200))),
      e.clientX,
      e.clientY,
    );
  };
  useEffect(() => {
    const el = scroller.current;
    if (!whole || !el) return;
    const onWheel = (e: WheelEvent) => pinch.current(e);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [whole]);
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const el = scroller.current;
    if (!whole || !el || e.button !== 0 || e.pointerType === "touch" || (e.target as Element).closest("button")) return;
    const from = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop };
    const move = (m: globalThis.PointerEvent) => el.scrollTo(from.x - m.clientX, from.y - m.clientY);
    const end = new AbortController();
    window.addEventListener("pointermove", move, { signal: end.signal });
    for (const stop of ["pointerup", "pointercancel", "blur"])
      window.addEventListener(stop, () => end.abort(), { signal: end.signal });
  };
  // In: the first step above the current zoom; out: the last one below it (a fitted zoom sits between steps).
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001);
    if (next) zoomTo(next);
  };
  return (
    <div
      className={`teamcanvas${whole ? " is-whole" : ""}${zoom < FAR ? " is-far" : ""}`}
      style={{ "--teamcanvas-zoom": zoom } as CSSProperties}
    >
      <div className="teamcanvas__scroll" ref={scroller} onPointerDown={drag}>
        <div className="teamcanvas__sizer" style={{ width: width * zoom, height: height * zoom }}>
          <div className="teamcanvas__stage" style={{ width, height, transform: `scale(${zoom})` }}>
            {children}
          </div>
        </div>
      </div>
      <div className="teamcanvas__zoom" role="toolbar" aria-label={t("team.zoom")}>
        <IconButton size="sm" label={t("team.zoomOut")} icon={<Icons.Minus size={14} />} onClick={() => step(-1)} />
        <span className="teamcanvas__zoomval">{Math.round(zoom * 100)}%</span>
        <IconButton size="sm" label={t("team.zoomIn")} icon={<Icons.Plus size={14} />} onClick={() => step(1)} />
        <IconButton
          size="sm"
          label={t(whole ? "team.whole" : "team.fit")}
          icon={<Icons.Maximize2 size={14} />}
          onClick={() => {
            own.current = false;
            setZoom(fitting());
          }}
        />
      </div>
    </div>
  );
}
