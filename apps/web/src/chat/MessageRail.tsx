import "./MessageRail.css";
import type { Message } from "@apx/protocol";
import { Button, Icons, type StickyScrollHandle, Tooltip } from "@apx/ui";
import { type RefObject, useEffect, useState } from "react";
import { useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { railWindow } from "../routines/railWindow.ts";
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
  const [{ height, id, slot }, setView] = useState({ height: 0, id: "", slot: 12 });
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
      const slot = matchMedia("(pointer: coarse), (max-width:640px)").matches ? 24 : 12;
      setView((old) => (old.height === height && old.id === id && old.slot === slot ? old : { height, id, slot }));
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
  const { from, to } = railWindow(messages.length, active, height - 16, slot);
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
      <nav style={{ height }} aria-label={t("map.chat")}>
        {from > 0 && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("chat.older")}
            onClick={() => jump(Math.max(0, from - Math.ceil((to - from) / 2)))}
          >
            <Icons.ChevronUp size={14} />
          </Button>
        )}
        {messages.slice(from, to).map((m, k) => {
          const i = from + k;
          const mark = messageMark(m, i === messages.length - 1, tasks);
          const label = `${t(`map.${mark.tone}`)} · ${i + 1} ${mark.excerpt}`;
          return (
            <Tooltip key={m.id} content={<span className="msgmap__preview">{label}</span>} side="right" delay={80}>
              <Button
                className={`msgmap__mark is-${mark.tone}`}
                style={{ height: slot }}
                size="sm"
                variant="ghost"
                aria-label={label}
                aria-current={i === active ? "step" : undefined}
                onClick={() => jump(i)}
              >
                <span style={{ width: mark.width }} />
              </Button>
            </Tooltip>
          );
        })}
        {to < messages.length && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("map.later")}
            onClick={() => jump(Math.min(messages.length - 1, to + Math.floor((to - from) / 2)))}
          >
            <Icons.ChevronDown size={14} />
          </Button>
        )}
      </nav>
      {place && (
        <Button
          size="sm"
          variant="secondary"
          className="msgmap__back"
          style={{ top: height - 44 }}
          onClick={back}
          leadingIcon={<Icons.RotateCcw size={13} />}
        >
          {t("map.back")}
        </Button>
      )}
    </div>
  );
}
