import { IconButton, Icons } from "@apx/ui";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";

const ZOOMS = [0.35, 0.5, 0.65, 0.8, 1, 1.15] as const;

/**
 * The dotted paper a drawing of cards and curves sits on: it scrolls, starts fitted to the width when the drawing is
 * wider, and zooms. The team's chart and the map of agents.
 */
export function ZoomCanvas({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [fitted, setFitted] = useState(false);
  /** The scroller's inside, so fitting never leaves a horizontal scrollbar. */
  const fitting = () => {
    const room = scroller.current?.clientWidth || width;
    return Math.max(ZOOMS[0], Math.min(1, room / width));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: fitted once, to the first drawing; the owner zooms from there.
  useLayoutEffect(() => {
    if (fitted || !scroller.current) return;
    setZoom(fitting());
    setFitted(true);
  }, [width, fitted]);
  // In: the first step above the current zoom; out: the last one below it (a fitted zoom sits between steps).
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001);
    if (next) setZoom(next);
  };
  return (
    <div className="teamcanvas">
      <div className="teamcanvas__scroll" ref={scroller}>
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
          label={t("team.fit")}
          icon={<Icons.Maximize2 size={14} />}
          onClick={() => setZoom(fitting())}
        />
      </div>
    </div>
  );
}
