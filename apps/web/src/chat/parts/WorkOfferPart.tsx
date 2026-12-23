import "../../styles/chat-cards.css";
import "./work-offer.css";
import type { Part, Task } from "@apx/protocol";
import { secureRequestKey } from "@apx/protocol/client";
import { Button, Icons, Menu } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { send } from "../../data/actions.ts";
import { answerOffer, type OfferRefusal } from "../../data/offers.ts";
import { useData } from "../../data/state.ts";
import { ensureTask, useTasks } from "../../data/tasks.ts";
import { usePack, useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { AcceptProposals } from "../../tasks/AcceptProposals.tsx";

type Offer = Extract<Part, { type: "work_offer" }>;

/**
 * Work apart the owner did not ask for, asked before it starts (DECISIONS.md#d-322): its own session, or a task in a
 * project. "Do it here" sends the owner's words to this chat; New session / New task starts it. Once answered it is
 * one line, with a link to where the work runs.
 */
export function WorkOfferPart(props: { part: Offer; threadId: string; messageId: string }) {
  return usePack("cards") ? <WorkOffer {...props} /> : <span>{props.part.title}</span>;
}

function WorkOffer({ part, threadId, messageId }: { part: Offer; threadId: string; messageId: string }) {
  const t = useT();
  const project = useData((s) => (part.project_id ? s.projects.find((p) => p.id === part.project_id) : undefined));
  const task = useTasks((s) => (part.task_id ? s.tasks[part.task_id] : undefined));
  useEffect(() => {
    if (part.task_id) ensureTask(part.task_id);
  }, [part.task_id]);
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState<"start" | "here">();
  const [refusal, setRefusal] = useState<Exclude<OfferRefusal, "needs_assignee">>();
  const [picking, setPicking] = useState<Task>();
  // One key per attempt: a retry after a lost answer reuses it, so the core never starts the work twice.
  const attempt = useRef<{ intent: string; key: string } | undefined>(undefined);
  const session = part.kind === "session";
  const projectName = project?.name ?? "";

  const answer = async (choice: "start" | "here", assignee?: string, description?: string) => {
    if (busy) return;
    // A task nobody is on yet: who does it is asked first (the core would refuse it with needs_assignee).
    if (choice === "start" && !assignee && !session && !part.agent_id && task) return setPicking(task);
    const intent = `${choice}:${remember}:${assignee ?? ""}:${description ?? ""}`;
    if (attempt.current?.intent !== intent) attempt.current = { intent, key: secureRequestKey() };
    setBusy(choice);
    setRefusal(undefined);
    const r = await answerOffer(
      {
        thread: threadId,
        message: messageId,
        offer: part.offer_id,
        choice,
        ...(remember ? { remember: true as const } : {}),
        ...(assignee ? { assignee } : {}),
        ...(description ? { description } : {}),
      },
      attempt.current.key,
    );
    if (r.ok || r.final) attempt.current = undefined;
    setBusy(undefined);
    if (r.ok) {
      if (r.say) await send(threadId, r.say).catch(() => {});
    } else if (r.reason === "needs_assignee" && task) setPicking(task);
    else setRefusal(r.reason === "needs_assignee" ? "other" : r.reason);
    // The card now shows the task as it is: open it on what changed, to be read before it starts.
    if (!r.ok && r.reason === "proposal_changed") setOpen(true);
  };

  if (part.state !== "offered") {
    const line =
      part.state === "started"
        ? session
          ? t("workOffer.startedSession")
          : t("workOffer.startedTask", { project: projectName })
        : part.state === "here"
          ? t("workOffer.doneHere")
          : t("workOffer.closed");
    const target = part.state === "started" ? part.thread_id : undefined;
    return (
      <div className="inputcard workoffer workoffer--done">
        <span className="workoffer__line">
          <b className="workoffer__name">{part.title}</b>
          <span className="workoffer__state">{line}</span>
        </span>
        {target && (
          <Button variant="link" size="sm" onClick={() => go.inboxThread(target)}>
            {t(session ? "workOffer.openSession" : "workOffer.openTask")}
          </Button>
        )}
      </div>
    );
  }

  const brief = session ? part.brief : task?.description;
  const askNext = t("workOffer.askNext");
  const dontAsk = t("workOffer.dontAsk");
  return (
    <div className="inputcard workoffer">
      <div className="workoffer__head">
        {session
          ? projectName
            ? t("workOffer.askSessionIn", { project: projectName })
            : t("workOffer.askSession")
          : t("workOffer.askTask", { project: projectName })}
      </div>
      <div className="workoffer__body">
        {brief?.trim() ? (
          <Button
            variant="link"
            size="sm"
            className="workoffer__title"
            aria-expanded={open}
            trailingIcon={open ? <Icons.ChevronUp size={14} /> : <Icons.ChevronDown size={14} />}
            onClick={() => setOpen((o) => !o)}
          >
            {part.title}
          </Button>
        ) : (
          <p className="workoffer__title">{part.title}</p>
        )}
        {open && brief?.trim() && <p className="inputcard__description workoffer__brief">{brief}</p>}
        {!session && task?.proposal_from && (
          <p className="inputcard__reason">{t(`taskCard.from.${task.proposal_from}`)}</p>
        )}
        <div className="workoffer__options">
          <span className="workoffer__label">{t("workOffer.options")}</span>
          <Menu
            align="start"
            trigger={
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${t("workOffer.options")}: ${remember ? dontAsk : askNext}`}
                trailingIcon={<Icons.ChevronDown size={14} />}
              >
                {remember ? dontAsk : askNext}
              </Button>
            }
            items={[
              { label: askNext, checked: !remember, onSelect: () => setRemember(false) },
              { label: dontAsk, checked: remember, onSelect: () => setRemember(true) },
            ]}
          />
        </div>
        {refusal && (
          <p className="inputcard__reason" role="alert">
            {t(`workOffer.error.${refusal}`)}
          </p>
        )}
        <div className="workoffer__actions">
          <Button
            variant="ghost"
            size="sm"
            loading={busy === "here"}
            disabled={Boolean(busy)}
            onClick={() => void answer("here")}
          >
            {t("workOffer.here")}
          </Button>
          <Button size="sm" loading={busy === "start"} disabled={Boolean(busy)} onClick={() => void answer("start")}>
            {t(session ? "workOffer.newSession" : "workOffer.newTask")}
          </Button>
        </div>
      </div>
      {picking && (
        <AcceptProposals
          tasks={[picking]}
          onClose={() => setPicking(undefined)}
          onAccept={async ([row]) => {
            if (!row?.choice.assignee) return;
            await answer("start", row.choice.assignee, row.choice.description);
          }}
        />
      )}
    </div>
  );
}
