import "./OlderMessages.css";
import { Button, Icons } from "@apx/ui";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { loadMessage, loadOlder } from "../data/olderMessages.ts";
import { useT } from "../i18n/index.ts";
import { nav, useNav } from "../shell/nav.ts";

/** How close to the top (px) the reader gets before earlier messages are read. */
const REACH = 200;
const near = (mark: Element, root: Element) =>
  mark.getBoundingClientRect().bottom > root.getBoundingClientRect().top - REACH;

/**
 * The top of a chat that opened on its newest messages: earlier ones load when the reader reaches it (or asks), and
 * the view stays on what they were reading. `rows` changes when the earlier messages are in.
 */
export function OlderMessages({
  thread,
  state,
  rows,
  scroller,
}: {
  thread: string;
  state: "more" | "loading" | undefined;
  rows: unknown;
  scroller: () => HTMLElement | null | undefined;
}) {
  const t = useT();
  const target = useNav((s) => s.messageTarget);
  useEffect(() => {
    if (target?.thread !== thread) return;
    let active = true;
    void loadMessage(thread, target.message, () => active && nav.get().messageTarget === target);
    return () => {
      active = false;
    };
  }, [target, thread]);
  const mark = useRef<HTMLDivElement>(null);
  // The row the reader sees on top, and how far down it was: it is put back there once earlier rows are in front.
  // The scroller is kept too: its handle is re-attached only after this component's layout effects run.
  const kept = useRef<{ el: HTMLElement; anchor: Element; offset: number; stop: () => void }>(undefined);

  const load = () => {
    const el = scroller();
    const anchor = mark.current?.nextElementSibling;
    if (el && anchor && !kept.current) {
      const at = () => anchor.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const track = () => {
        if (kept.current) kept.current.offset = at();
      };
      el.addEventListener("scroll", track, { passive: true });
      kept.current = { el, anchor, offset: at(), stop: () => el.removeEventListener("scroll", track) };
    }
    void loadOlder(thread);
  };
  const latest: RefObject<() => void> = useRef(load);
  latest.current = load;

  // biome-ignore lint/correctness/useExhaustiveDependencies: put back once the earlier rows are drawn
  useLayoutEffect(() => {
    const was = kept.current;
    if (!was || state === "loading") return;
    kept.current = undefined;
    was.stop();
    if (!was.anchor.isConnected) return;
    const moved = was.anchor.getBoundingClientRect().top - was.el.getBoundingClientRect().top - was.offset;
    was.el.scrollTop += moved;
  }, [rows, state]);

  // Every move of the scroll, not an IntersectionObserver: a page that went in front between two of its checks
  // leaves it seeing no change, and the reader at the top with nothing loading.
  const shown = state !== undefined;
  useEffect(() => {
    const root = scroller();
    if (!root || !shown) return;
    const check = () => {
      if (mark.current && near(mark.current, root)) latest.current();
    };
    root.addEventListener("scroll", check, { passive: true });
    return () => root.removeEventListener("scroll", check);
  }, [scroller, shown]);

  // A short page leaves the top in view: keep reading back until it is out of sight or there is no more.
  // biome-ignore lint/correctness/useExhaustiveDependencies: checked again each time a page is in
  useEffect(() => {
    const el = mark.current;
    const root = scroller();
    if (state === "more" && el && root && near(el, root)) latest.current();
  }, [state]);

  if (!state) return null;
  return (
    <div ref={mark} className="transcript__older">
      <Button
        size="sm"
        variant="ghost"
        loading={state === "loading"}
        leadingIcon={<Icons.ArrowUp size={14} />}
        onClick={load}
      >
        {t("chat.older")}
      </Button>
    </div>
  );
}
