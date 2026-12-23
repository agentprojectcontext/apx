import type { Task, TaskWaiting, Thread } from "@apx/protocol";
import { Badge, Button, Icons } from "@apx/ui";
import { useState } from "react";
import { addRef } from "../chat/composer/contextRefs.ts";
import { shortWhen } from "../common/format.ts";
import { useData } from "../data/state.ts";
import { closeTask, settleTask, updateTask, useTasks } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { AcceptProposals } from "./AcceptProposals.tsx";
import { DueField } from "./TaskFields.tsx";

/**
 * What the owner does with the task, one set per state: mark it done; approve it or ask for changes in review; accept
 * or drop a proposal; reopen it closed. A commitment ends kept, missed or released instead.
 */
export function TaskFooter({ task, main }: { task: Task; main: Thread | undefined }) {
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
        <Button size="sm" variant="ghost" onClick={() => void closeTask(task.id, "dropped")}>
          {t("tasks.drop")}
        </Button>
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
          onClick={() => {
            // Back to work, and into its session, where the owner says what to change.
            void updateTask(task.id, { status: "doing", awaits_owner: false });
            go.thread(main?.id ?? task.thread_id);
          }}
        >
          {t("taskPanel.askChanges")}
        </Button>
      </>
    );
  return (
    <Button
      size="sm"
      variant="outline"
      leadingIcon={<Icons.Check size={14} />}
      onClick={() => void closeTask(task.id, "done")}
    >
      {t("taskPanel.markDone")}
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
 * Only when it is the owner's turn: what the work waits on them for, and answering it from Home or in its own chat;
 * or, for a proposal, that nothing starts until they accept it.
 */
export function TaskNotice({
  task,
  waiting,
  main,
}: {
  task: Task;
  waiting: TaskWaiting[] | undefined;
  main: Thread | undefined;
}) {
  const t = useT();
  const name = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary")?.name ?? "APX");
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
  if (!task.awaits_owner) return null;
  const [ask, ...others] = waiting ?? [];
  // An approval or a sign-in has its own card, and several waits one each: those are answered in its chat.
  // So is the question of a task that is not to go on now: from Home the words would only be kept.
  const later = Boolean(task.start_at && Date.parse(task.start_at) > Date.now());
  const held = !task.assignee || Boolean(task.paused_at) || task.status === "review" || later;
  const toCard = !waiting || others.length > 0 || ask?.kind === "card" || (ask?.kind === "question" && held);
  return (
    <section className="taskpanel__notice apx-tone--warning" aria-label={t("taskPanel.wait.head")}>
      <p className="taskpanel__noticehead">
        <Icons.MessageSquare size={13} />
        {t("taskPanel.wait.head")}
      </p>
      {waiting && !waiting.some((w) => w.text) && (
        <p className="taskpanel__noticetext">{t("taskPanel.wait.unknown")}</p>
      )}
      {waiting?.map(
        (w) =>
          w.text && (
            <p key={w.input ?? w.kind} className="taskpanel__noticeask">
              {w.text}
            </p>
          ),
      )}
      {!others.length && ask?.options && <p className="taskpanel__noticetext">{ask.options.join(" · ")}</p>}
      <div className="taskpanel__noticefoot">
        <span>{ask && shortWhen(ask.at)}</span>
        <span className="taskpanel__noticeacts">
          <Button
            size="sm"
            variant={toCard ? "primary" : "ghost"}
            onClick={() => go.thread(main?.id ?? task.thread_id)}
          >
            {t("taskPanel.wait.open")}
          </Button>
          {!toCard && (
            <Button
              size="sm"
              leadingIcon={<Icons.MessageSquare size={14} />}
              onClick={() => {
                addRef("home", { kind: "task", id: task.id, label: task.title, about: true });
                go.thread("home");
              }}
            >
              {t("taskPanel.wait.answer", { name })}
            </Button>
          )}
        </span>
      </div>
    </section>
  );
}
