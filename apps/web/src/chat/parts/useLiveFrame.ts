import { type RefObject, useEffect, useState } from "react";
import { liveFrame } from "../../data/actions.ts";

const RETRY_MS = 1000;
const MIN_WIDTH = 320;
const MAX_WIDTH = 1600;

/** The latest picture of a tab while `enabled`, one call at a time; errors keep the last picture and try again. */
export function useLiveFrame(
  tab: string | undefined,
  enabled: boolean,
  box: RefObject<Element | null>,
): string | undefined {
  const [frame, setFrame] = useState<{ tab: string; src: string }>();
  useEffect(() => {
    if (!tab || !enabled) return;
    const width = Math.min(
      MAX_WIDTH,
      Math.max(MIN_WIDTH, Math.round((box.current?.clientWidth ?? 440) * (window.devicePixelRatio || 1))),
    );
    let alive = true;
    let seq = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = async () => {
      try {
        const f = await liveFrame(tab, seq, width);
        if (!alive) return;
        seq = f.seq;
        const src = f.src;
        if (src) setFrame({ tab, src });
        void next();
      } catch {
        if (alive) timer = setTimeout(() => void next(), RETRY_MS);
      }
    };
    void next();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [tab, enabled, box]);
  return frame && frame.tab === tab ? frame.src : undefined;
}
