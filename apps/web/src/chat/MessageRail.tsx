import "./MessageRail.css";
import type { Message } from "@apx/protocol";
import { Button, Icons, type StickyScrollHandle } from "@apx/ui";
import { type RefObject, useEffect, useState } from "react";
import { Timeline } from "../common/Timeline.tsx";
import { useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { messageMark } from "./messageMark.ts";

function at(rows: NodeListOf<HTMLElement>, y: number) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows.item(mid).getBoundingClientRect().bottom < y) lo = mid + 1;
    else hi = mid;
  }
  return rows[Math.min(lo, rows.length - 1)];
}

type Place = { row: HTMLElement; offset: number };
export function MessageRail({
  messages,
  scroll,
}: {
  messages: Message[];
  scroll: RefObject<StickyScrollHandle | null>;
}) {
  const t = useT();
  const tasks = useTasks((s) => s.tasks);
  const [place, setPlace] = useState<Place>();
  const [{ height, id }, setView] = useState({ height: 0, id: "" });
  useEffect(() => {
    const content = scroll.current?.content();
    const box = content?.parentElement;
    if (!box || !content) return;
    let rows = content.querySelectorAll<HTMLElement>(":scope > [data-msg]");
    let frame = 0;
    const measure = () => {
      frame = 0;
      const height = box.clientHeight;
      const id = at(rows, box.getBoundingClientRect().top + height / 2)?.dataset.msg ?? "";
      setView((old) => (old.height === height && old.id === id ? old : { height, id }));
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(measure);
    };
    const changes = new MutationObserver(() => {
      rows = content.querySelectorAll<HTMLElement>(":scope > [data-msg]");
      schedule();
    });
    changes.observe(content, { childList: true });
    const size = new ResizeObserver(schedule);
    size.observe(box);
    size.observe(content);
    box.addEventListener("scroll", schedule);
    return () => {
      changes.disconnect();
      size.disconnect();
      box.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    };
  }, [scroll]);
  const active = messages.findIndex((m) => m.id === id);
  function jump(index: number) {
    const content = scroll.current?.content();
    const box = content?.parentElement;
    const target = content?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(messages[index]?.id ?? "")}"]`);
    if (!content || !box || !target) return;
    const top = box.getBoundingClientRect().top;
    const row = at(content.querySelectorAll<HTMLElement>(":scope > [data-msg]"), top);
    if (row && !place) setPlace({ row, offset: row.getBoundingClientRect().top - top });
    scroll.current?.release();
    box.scrollTop += target.getBoundingClientRect().top - top - Math.max(16, (height - target.offsetHeight) / 2);
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.classList.add("is-flash");
    target.addEventListener("animationend", () => target.classList.remove("is-flash"), { once: true });
  }
  function back() {
    const box = scroll.current?.content()?.parentElement;
    if (box && place && box.contains(place.row)) {
      scroll.current?.release();
      box.scrollTop += place.row.getBoundingClientRect().top - box.getBoundingClientRect().top - place.offset;
    }
    setPlace(undefined);
  }
  if (height < 96 || messages.length < 2) return null;
  return (
    <div className="msgmap">
      <div className="msgmap__side" style={{ height }}>
        <Timeline
          items={messages}
          active={active}
          label={t("map.chat")}
          earlier={(n) => t("map.earlier", { n })}
          later={(n) => t("map.later", { n })}
          onJump={jump}
          describe={(message, i) => {
            const mark = messageMark(message, i === messages.length - 1, tasks);
            return {
              id: message.id,
              tone: mark.tone,
              width: mark.width,
              label: `${t(`map.${mark.tone}`)} · ${mark.excerpt}`,
            };
          }}
        />
        {place && (
          <Button
            size="sm"
            variant="secondary"
            className="msgmap__back"
            onClick={back}
            leadingIcon={<Icons.RotateCcw size={13} />}
          >
            {t("map.back")}
          </Button>
        )}
      </div>
    </div>
  );
}
