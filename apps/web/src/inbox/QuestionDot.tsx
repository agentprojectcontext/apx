import "./QuestionDot.css";
import type { PendingInput, Thread } from "@apx/protocol";
import { Button, Icons, Popover } from "@apx/ui";
import { Suspense, useRef, useState } from "react";
import { useQuestions } from "../data/pendingQuestions.ts";
import { canReply } from "../data/questionKinds.ts";
import { dismiss, pointToQuestion, useDismissed } from "../data/questionNotice.ts";
import { useT } from "../i18n/index.ts";
import { InputPart } from "../lazy.ts";
import { go } from "../shell/nav.ts";

export function QuestionDot({ thread }: { thread: Thread }) {
  const items = useQuestions(thread.id);
  return items.length ? <Questions thread={thread} items={items} /> : null;
}
function Questions({ thread, items }: { thread: Thread; items: PendingInput[] }) {
  const t = useT();
  const pointer = useRef(false);
  const [open, setOpen] = useState(false);
  const label = `${t("map.waiting")} · ${thread.title}`;
  return (
    <Popover
      label={label}
      side="right"
      align="start"
      width={358}
      className="question-pop"
      openOnHover
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          className="question-dot"
          aria-label={label}
          onPointerDown={() => {
            pointer.current = true;
          }}
          onPointerUp={() => {
            pointer.current = false;
          }}
          onPointerCancel={() => {
            pointer.current = false;
          }}
          onFocus={() => {
            if (!pointer.current) setOpen(true);
          }}
        >
          <span aria-hidden>?</span>
        </Button>
      }
    >
      <strong>{thread.title}</strong>
      {items.map((q) => (
        <section key={q.id}>
          {canReply(q) ? (
            <Suspense fallback={q.prompt}>
              <InputPart
                quick
                part={{
                  type: "input",
                  input_id: q.id,
                  kind: q.kind,
                  prompt: q.prompt,
                  state: q.state,
                  options: q.options,
                  multi: q.multi,
                }}
                thread={q.thread_id}
              />
            </Suspense>
          ) : (
            <p>{q.prompt}</p>
          )}
          <div className="question-pop__links">
            <Dismiss q={q} close={() => setOpen(false)} />
            <Button
              className="question-pop__go"
              variant="outline"
              trailingIcon={<Icons.ArrowRight size={13} />}
              size="sm"
              onClick={() => {
                setOpen(false);
                pointToQuestion(q);
                if (q.message_id) go.message(thread.id, q.message_id, thread.engine);
                else go.inboxThread(thread.id);
              }}
            >
              {t("map.go")}
            </Button>
          </div>
        </section>
      ))}
    </Popover>
  );
}

function Dismiss({ q, close }: { q: PendingInput; close: () => void }) {
  const t = useT();
  const hidden = useDismissed(q);
  return hidden ? null : (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        dismiss(q);
        close();
      }}
    >
      {t("map.dismiss")}
    </Button>
  );
}
