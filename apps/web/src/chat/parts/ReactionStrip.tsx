import { reactionOrder } from "@apx/protocol/owner-reactions";
import { IconButton } from "@apx/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n/index.ts";

type Emoji = ReturnType<typeof reactionOrder>[number];
const key = "apx.recentReactions";
function recent() {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function rememberReaction(emoji: Emoji) {
  try {
    localStorage.setItem(key, reactionOrder(recent(), emoji).join(","));
  } catch {
    // Private browsing may not allow preferences.
  }
}

export function ReactionStrip({ mine, choose }: { mine: string | undefined; choose: (emoji: Emoji) => void }) {
  const t = useT();
  const [order] = useState(() => reactionOrder(recent(), mine));
  const row = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    function edges() {
      if (!el) return;
      el.toggleAttribute("data-left", el.scrollLeft > 1);
      el.toggleAttribute("data-right", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    }
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 38 : 1);
    };
    const observer = new ResizeObserver(edges);
    observer.observe(el);
    edges();
    el.addEventListener("scroll", edges);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", edges);
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  return (
    <div
      ref={row}
      className="answer-emojis"
      onPointerDown={(e) => {
        drag.current =
          e.pointerType === "mouse" && e.button === 0
            ? { x: e.clientX, left: e.currentTarget.scrollLeft, moved: false }
            : null;
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (!start || !(e.buttons & 1)) return;
        if (!start.moved && Math.abs(start.x - e.clientX) < 5) return;
        start.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.scrollLeft = start.left + start.x - e.clientX;
      }}
      onClickCapture={(e) => {
        if (drag.current?.moved && e.detail) e.stopPropagation();
        drag.current = null;
      }}
    >
      {order.map((emoji) => (
        <IconButton
          key={emoji}
          active={emoji === mine}
          label={emoji === mine ? `${t("msg.removeReaction")}: ${emoji}` : emoji}
          tooltip={emoji === mine ? t("msg.removeReaction") : false}
          icon={<span aria-hidden="true">{emoji}</span>}
          onClick={() => choose(emoji)}
        />
      ))}
    </div>
  );
}
