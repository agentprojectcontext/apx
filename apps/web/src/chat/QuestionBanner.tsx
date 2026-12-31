import "./QuestionBanner.css";
import { Button, IconButton, Icons, type StickyScrollHandle } from "@apx/ui";
import { type RefObject, useEffect, useState } from "react";
import { useQuestions } from "../data/pendingQuestions.ts";
import type { NoticeItem } from "../data/questionKinds.ts";
import { dismiss, pointToQuestion, useDismissed } from "../data/questionNotice.ts";
import { useT } from "../i18n/index.ts";
import { nav } from "../shell/nav.ts";

type Scroll = RefObject<StickyScrollHandle | null>;
export function QuestionBanner({ thread, scroll }: { thread: string; scroll: Scroll }) {
  const items = useQuestions(thread);
  if (!items.length) return null;
  return (
    <div className="question-notices">
      {items.map((q) => (
        <Notice key={q.id} q={q} scroll={scroll} />
      ))}
    </div>
  );
}
function Notice({ q, scroll }: { q: NoticeItem; scroll: Scroll }) {
  const proposal = q.kind === "proposal";
  const hidden = useDismissed(q);
  const t = useT();
  const [away, setAway] = useState(false);
  const { id, message_id: message } = q;
  useEffect(() => {
    const content = scroll.current?.content();
    const root = content?.parentElement;
    if (!content || !root || hidden || !message) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (last) setAway(!last.isIntersecting);
      },
      { root },
    );
    let card: Element | null = null;
    const locate = () => {
      if (card?.isConnected) return;
      observer.disconnect();
      card = content.querySelector(`[data-msg="${CSS.escape(message)}"] [data-question="${CSS.escape(id)}"]`);
      if (card) observer.observe(card);
      else setAway(true);
    };
    locate();
    const mounted = new MutationObserver(locate);
    mounted.observe(content, { childList: true, subtree: true });
    return () => {
      mounted.disconnect();
      observer.disconnect();
    };
  }, [scroll, id, message, hidden]);
  if (!away || hidden || !message) return null;
  return (
    <div className="question-notice">
      <Button
        size="sm"
        variant="ghost"
        title={q.prompt}
        aria-label={`${t(proposal ? "map.goProposal" : "map.go")}: ${q.prompt}`}
        leadingIcon={proposal ? <Icons.ListChecks size={14} /> : <Icons.MessageCircle size={14} />}
        onClick={() => {
          pointToQuestion(q);
          nav.set({ focus: `msg:${message}`, messageTarget: { thread: q.thread_id, message } });
        }}
      >
        {q.prompt}
      </Button>
      <IconButton size="sm" label={t("map.dismiss")} icon={<Icons.X size={14} />} onClick={() => dismiss(q)} />
    </div>
  );
}
