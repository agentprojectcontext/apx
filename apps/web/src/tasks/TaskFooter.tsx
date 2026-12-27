import type { Task, TaskWaiting, Thread } from "@apx/protocol";
import { takesWords } from "@apx/protocol/task-talk";
import { Badge, Button, Icons, Skeleton, Textarea } from "@apx/ui";
import { useEffect, useState } from "react";
import { InputPart } from "../chat/parts/InputPart.tsx";
import { shortWhen } from "../common/format.ts";
import { loadThread, send } from "../data/actions.ts";
import { useData } from "../data/state.ts";
import { closeTask, settleTask, stopWaiting, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go, openTaskChat } from "../shell/nav.ts";
import { AcceptProposals } from "./AcceptProposals.tsx";
import { DueField } from "./TaskFields.tsx";
import { talkAbout } from "./TaskTalk.tsx";
import { askedByPerson } from "./taskWords.ts";

/**
 * What the owner does with the task, one set per state: mark it done or drop it; approve it or ask for changes in
 * review; accept or drop a proposal; reopen it closed. A commitment ends kept, missed or released instead.
 */
export function TaskFooter({ task }: { task: Task }) {
  const t = useT();
  if (task.kind === "commitment") return <CommitmentActions task={task} />;
  if (task.state !== "open")
    return (
      <Button
        size="sm"
        variant="secondary"
        leadingIcon={<Icons.RotateCcw size={14} />}
        onClick={() => void closeTask(task.id, "open")}
      >
        {t("tasks.reopen")}
      </Button>
    );
  if (task.proposed)
    return (
      <>
        <AcceptProposalButton task={task} />
        <DropButton task={task} />
      </>
    );
  if (task.status === "review")
    return (
      <>
        <Button size="sm" leadingIcon={<Icons.Check size={14} />} onClick={() => void closeTask(task.id, "done")}>
          {t("taskPanel.approve")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          // The owner says what to change, and their agent sends it back to work with those words.
          onClick={() => talkAbout(task.id)}
        >
          {t("taskPanel.askChanges")}
        </Button>
        <DropButton task={task} />
      </>
    );
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        leadingIcon={<Icons.Check size={14} />}
        onClick={() => void closeTask(task.id, "done")}
      >
        {t("taskPanel.markDone")}
      </Button>
      <DropButton task={task} />
    </>
  );
}

function DropButton({ task }: { task: Task }) {
  const t = useT();
  return (
    <Button size="sm" variant="ghost" onClick={() => void closeTask(task.id, "dropped")}>
      {t("tasks.drop")}
    </Button>
  );
}

/** A commitment ends kept, missed or released; a new date agreed with the person keeps it open. */
function CommitmentActions({ task }: { task: Task }) {
  const t = useT();
  if (task.state !== "open")
    return (
      <>
        {task.outcome && (
          <Badge tone={task.outcome === "kept" ? "brand" : "neutral"}>{t(`tasks.outcome.${task.outcome}`)}</Badge>
        )}
        <Button size="sm" variant="secondary" onClick={() => void closeTask(task.id, "open")}>
          {t("tasks.reopen")}
        </Button>
      </>
    );
  return (
    <>
      {task.renegotiated > 0 && <Badge>{t("tasks.renegotiated", { n: String(task.renegotiated) })}</Badge>}
      <Button size="sm" leadingIcon={<Icons.Check size={14} />} onClick={() => void settleTask(task.id, "kept")}>
        {t("tasks.kept")}
      </Button>
      <Button size="sm" variant="secondary" onClick={() => void settleTask(task.id, "missed")}>
        {t("tasks.missed")}
      </Button>
      <DueField
        size="sm"
        label={t("tasks.newDate")}
        value={undefined}
        onChange={(v) => v && void settleTask(task.id, "renegotiated", v)}
      />
      <Button size="sm" variant="ghost" onClick={() => void settleTask(task.id, "dropped")}>
        {t("tasks.release")}
      </Button>
    </>
  );
}

function AcceptProposalButton({ task }: { task: Task }) {
  const t = useT();
  const [reviewing, setReviewing] = useState<Task>();
  return (
    <>
      <Button size="sm" leadingIcon={<Icons.Check size={14} />} onClick={() => setReviewing(task)}>
        {t(task.proposal_intent === "capture" ? "tasks.proposal.save" : "tasks.accept")}
      </Button>
      {reviewing && <AcceptProposals tasks={[reviewing]} onClose={() => setReviewing(undefined)} />}
    </>
  );
}

/**
 * Only when it is the owner's turn: what the work waits on them for, with its card or the way to answer it; or, for a
 * proposal, that nothing starts until they accept it.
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
  const name = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary")?.name ?? "APX");
  const worker = useData((s) => s.agents[session?.agent_ids[0] ?? ""]?.name);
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
  if (!task.awaits_owner) return null;
  // Who waits is answered right here: on its card, or with words that go to its chat (DECISIONS.md#d-348).
  const inCard = (w: TaskWaiting) => Boolean(w.input && w.thread);
  const cards = waiting?.filter(inCard) ?? [];
  const asks = waiting?.filter((w) => !inCard(w)) ?? [];
  // Left from a chat that is not the task's, as a routine's: what helps the owner is the chat of who works it, and only
  // without one the place it was asked in.
  const from = asks.find((w) => w.kind === "hold")?.thread;
  const waits = takesWords(task) ? asks.find((w) => w.agent && w.thread) : undefined;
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
          {waits?.thread && <AnswerBox thread={waits.thread} agent={waits.agent} />}
          <div className="taskpanel__noticefoot">
            <span>{asks[0] && shortWhen(asks[0].at)}</span>
            <span className="taskpanel__noticeacts">
              {asks.some((w) => w.kind === "question") ? null : (
                <Button size="sm" variant="ghost" onClick={() => void stopWaiting(task.id)}>
                  {t("tasks.notWaiting")}
                </Button>
              )}
              {from && !waits && session && worker ? (
                <Button size="sm" variant="secondary" onClick={() => openTaskChat(session.id)}>
                  {t("taskPanel.talk.openWith", { name: worker })}
                </Button>
              ) : from ? (
                <Button size="sm" variant="secondary" onClick={() => openTaskChat(from)}>
                  {t(waits ? "taskPanel.wait.chat" : "taskPanel.wait.where")}
                </Button>
              ) : null}
              {!waits && (
                <Button size="sm" leadingIcon={<Icons.MessageSquare size={14} />} onClick={() => talkAbout(task.id)}>
                  {t("taskPanel.wait.answer", { name })}
                </Button>
              )}
            </span>
          </div>
        </section>
      )}
    </>
  );
}

/** Words for the agent that waits: they go to its chat, without leaving the task. */
function AnswerBox({ thread, agent }: { thread: string; agent: string | undefined }) {
  const t = useT();
  const name = useData((s) => (agent ? s.agents[agent]?.name : undefined)) ?? t("chat.theAgent");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const label = t("taskPanel.wait.write", { name });
  const give = async () => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    await send(thread, words);
    setText("");
    setBusy(false);
  };
  return (
    <form
      className="taskpanel__answer"
      onSubmit={(e) => {
        e.preventDefault();
        void give();
      }}
    >
      <Textarea
        rows={2}
        value={text}
        aria-label={label}
        placeholder={label}
        disabled={busy}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void give();
        }}
      />
      <Button size="sm" type="submit" disabled={!text.trim()} loading={busy}>
        {t("taskPanel.wait.send")}
      </Button>
    </form>
  );
}

/** The chat with that person: the one last used, when they write on several apps. */
const personChat = (threads: Thread[], person: string | undefined): Thread | undefined =>
  threads
    .filter((th) => person && th.channel?.person_id === person)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];

/** It waits for the owner to decide: give it to an agent as a task, or write to who asked. */
function RequestNotice({ task }: { task: Task }) {
  const t = useT();
  const [starting, setStarting] = useState(false);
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
          <Button size="sm" leadingIcon={<Icons.Play size={14} />} onClick={() => setStarting(true)}>
            {t("tasks.convert")}
          </Button>
        </span>
      </div>
      {starting && <AcceptProposals tasks={[task]} onClose={() => setStarting(false)} />}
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
        <>
          <InputPart part={part} />
          <Button size="sm" variant="ghost" onClick={() => go.thread(thread)}>
            {t("taskPanel.wait.chat")}
          </Button>
        </>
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
