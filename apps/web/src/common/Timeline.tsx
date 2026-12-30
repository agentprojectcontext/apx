import "./Timeline.css";
import { Button, Icons, Tooltip } from "@apx/ui";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { RAIL_SLOT, railWindow } from "./railWindow.ts";

type Mark = { id: string; label: string; tone: string; width?: number };

/** Both transcripts use the same moving window. Only build labels for the visible slice. */
export function Timeline<T>({
  items,
  active,
  label,
  describe,
  earlier,
  later,
  onJump,
}: {
  items: T[];
  active: number;
  label: string;
  describe: (item: T, index: number) => Mark;
  earlier: (count: number) => string;
  later: (count: number) => string;
  onJump: (index: number) => void;
}) {
  const rail = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setHeight(el.clientHeight - 12));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const { from, to } = railWindow(items.length, active, height);
  const after = items.length - to;
  return (
    <nav
      ref={rail}
      className="timeline"
      aria-label={label}
      style={{ "--rail-slot": `${RAIL_SLOT}px` } as CSSProperties}
    >
      {height > 0 && (
        <div className="timeline__track">
          {from > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="timeline__more"
              title={earlier(from)}
              leadingIcon={<Icons.ChevronUp size={12} />}
              onClick={() => onJump(from - 1)}
            >
              {from}
            </Button>
          )}
          {items.slice(from, to).map((item, k) => {
            const i = from + k;
            const mark = describe(item, i);
            return (
              <Tooltip
                key={mark.id}
                content={<span className="timeline__preview">{mark.label}</span>}
                side="right"
                delay={80}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={mark.label}
                  aria-current={i === active ? "step" : undefined}
                  className={`timeline__mark is-${mark.tone}`}
                  style={mark.width ? ({ "--rail-rest": `${mark.width}px` } as CSSProperties) : undefined}
                  onClick={() => onJump(i)}
                />
              </Tooltip>
            );
          })}
          {after > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="timeline__more"
              title={later(after)}
              leadingIcon={<Icons.ChevronDown size={12} />}
              onClick={() => onJump(to)}
            >
              {after}
            </Button>
          )}
        </div>
      )}
    </nav>
  );
}
