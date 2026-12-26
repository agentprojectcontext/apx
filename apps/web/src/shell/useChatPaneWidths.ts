import { useLayoutEffect, useRef, useState } from "react";
import { splitChats } from "./splitChats.ts";

/** The chat area's size while the split renderer is on, shared with the menus through the split store. */
export function useChatPaneWidths(enabled: boolean) {
  const container = useRef<HTMLFieldSetElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = container.current;
    if (!enabled || !el) return;
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight };
      setSize((s) => (s.w === next.w && s.h === next.h ? s : next));
      splitChats.set({ room: next });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);

  return { container, ...size };
}
