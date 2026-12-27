import type { Task, TaskWaiting, Thread } from "@apx/protocol";
import { Button, Icons, Skeleton } from "@apx/ui";
import { useEffect } from "react";
import { InputPart } from "../chat/parts/InputPart.tsx";
import { shortWhen } from "../common/format.ts";
import { loadThread } from "../data/actions.ts";
import { useData } from "../data/state.ts";
import { stopWaiting, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go, openTaskChat } from "../shell/nav.ts";
import { askedByPerson, toApprove } from "./taskStands.ts";

/**
 * Only when it is the owner's turn: what the work waits on them for, with its card to answer (words go in the box of the
 * task); or, for a proposal, that nothing starts until they accept it.
 */
export function TaskNotice({
  task,
  waiting,
  session,
}: {
  task: Task;
  waiting: TaskWaiting[] | undefined;
  /** The chat of who works it. */
  session: Thread | undefined;
}) {
  const t = useT();
  const parent = useTasks((s) => (task.parent_id ? s.tasks[task.parent_id] : undefined));
  if (task.state !== "open") return null;
  if (task.proposed)
    return (
      <section className="taskpanel__notice apx-tone--violet" aria-label={t("taskPanel.proposal.head")}>
        <p className="taskpanel__noticehead">
          <Icons.CircleDashed size={13} />
          {t("taskPanel.proposal.head")}
        </p>
        <p className="taskpanel__noticetext">{t("taskPanel.proposal.body")}</p>
        {task.parent_id && (
          <div className="taskpanel__noticefoot">
            <span>{t("taskPanel.proposal.from", { title: parent?.title ?? task.parent_id })}</span>
            <Button size="sm" variant="secondary" onClick={() => task.parent_id && go.task(task.parent_id)}>
              {t("taskPanel.proposal.openParent")}
            </Button>
          </div>
        )}
      </section>
    );
  if (askedByPerson(task)) return <RequestNotice task={task} />;
  if (!task.awaits_owner || (toApprove(task) && !waiting?.length)) return null;
  // Who waits is answered on its card, or with words in the task's own box (DECISIONS.md#d-348).
  const inCard = (w: TaskWaiting) => Boolean(w.input && w.thread);
  const cards = waiting?.filter(inCard) ?? [];
  const asks = waiting?.filter((w) => !inCard(w)) ?? [];
  // Left from a chat that is not the task's, as a routine's: what was said there is only there.
  const from = asks.find((w) => w.kind === "hold")?.thread;
  const elsewhere = from && from !== session?.id ? from : undefined;
  if (!waiting) return null;
  return (
    <>
      {cards.map((w) => (
        <WaitingCard key={w.input} wait={w} />
      ))}
      {(asks.length > 0 || !cards.length) && (
        <section className="taskpanel__notice apx-tone--warning" aria-label={t("taskPanel.wait.head")}>
          <p className="taskpanel__noticehead">
            <Icons.MessageSquare size={13} />
            {t("taskPanel.wait.head")}
          </p>
          {asks.some((w) => w.text) ? (
            asks.map(
              (w) =>
                w.text && (
                  <p key={w.input ?? w.kind} className="taskpanel__noticeask">
                    {w.text}
                  </p>
                ),
            )
          ) : (
            <p className="taskpanel__noticetext">{t("taskPanel.wait.unknown")}</p>
          )}
          <div className="taskpanel__noticefoot">
            <span>{asks[0] && shortWhen(asks[0].at)}</span>
            <span className="taskpanel__noticeacts">
              {asks.some((w) => w.kind === "question") ? null : (
                <Button size="sm" variant="ghost" onClick={() => void stopWaiting(task.id)}>
                  {t("tasks.notWaiting")}
                </Button>
              )}
              {elsewhere && (
                <Button size="sm" variant="secondary" onClick={() => openTaskChat(elsewhere)}>
                  {t("taskPanel.wait.where")}
                </Button>
              )}
            </span>
          </div>
        </section>
      )}
    </>
  );
}

/** The chat with that person: the one last used, when they write on several apps. */
const personChat = (threads: Thread[], person: string | undefined): Thread | undefined =>
  threads
    .filter((th) => person && th.channel?.person_id === person)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];

/** It waits for the owner to decide: give it to an agent (its button, on top), or write to who asked. */
function RequestNotice({ task }: { task: Task }) {
  const t = useT();
  const chat = useData((s) => personChat(Object.values(s.threads), task.person_id)?.id);
  const name = task.person_name ?? "";
  return (
    <section className="taskpanel__notice apx-tone--violet" aria-label={t("taskPanel.request.head", { name })}>
      <p className="taskpanel__noticehead">
        <Icons.MessageSquare size={13} />
        {t("taskPanel.request.head", { name })}
      </p>
      <p className="taskpanel__noticetext">{t("taskPanel.request.body")}</p>
      <div className="taskpanel__noticefoot">
        <span className="taskpanel__noticeacts">
          {chat && (
            <Button size="sm" variant="secondary" onClick={() => go.thread(chat)}>
              {t("taskPanel.request.write", { name })}
            </Button>
          )}
        </span>
      </div>
    </section>
  );
}

/** The card its work stopped at, with its own buttons: settled here, the work goes on. */
function WaitingCard({ wait }: { wait: TaskWaiting }) {
  const t = useT();
  const { thread = "", input } = wait;
  const load = useData((s) => s.threadLoad[thread]);
  const part = useData((s) => {
    for (const m of s.messages[thread] ?? [])
      for (const p of m.parts) if (p.type === "input" && p.input_id === input) return p;
    return undefined;
  });
  useEffect(() => {
    if (load == null) void loadThread(thread);
  }, [load, thread]);
  return (
    <section className="taskpanel__ask" aria-label={t("taskPanel.wait.head")}>
      {part ? (
        <InputPart part={part} />
      ) : load === "error" || load === "ready" ? (
        <div className="taskpanel__notice apx-tone--warning">
          <p className="taskpanel__noticeask">{wait.text}</p>
          <div className="taskpanel__noticefoot">
            <span>{t("taskPanel.wait.lost")}</span>
            <Button size="sm" variant="secondary" onClick={() => void loadThread(thread)}>
              {t("common.retry")}
            </Button>
          </div>
        </div>
      ) : (
        <Skeleton height={120} />
      )}
    </section>
  );
}
