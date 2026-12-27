import "../styles/chat-cards.css";
import type { Thread } from "@apx/protocol";
import { Button, Icons, Menu } from "@apx/ui";
import { useEffect, useMemo } from "react";
import { shortWhen } from "../common/format.ts";
import { taskRowState } from "../common/taskStatus.ts";
import { useEngineLabels } from "../common/useEngineLabel.ts";
import { isWorking } from "../data/identity.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { ensureTask, useTasks } from "../data/tasks.ts";
import { useSaid } from "../data/threadPreview.ts";
import { useT } from "../i18n/index.ts";
import { ThreadAvatar } from "../inbox/ThreadAvatar.tsx";
import { go, nav, useNav } from "../shell/nav.ts";

/** Every chat its agents keep for one task, latest first. */
function useTaskChats(taskId: string): Thread[] {
  const threads = useData((s) => s.threads);
  return useMemo(
    () =>
      Object.values(threads)
        .filter((th) => th.task_id === taskId)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [threads, taskId],
  );
}

/** Beside a task chat's title: the task's state, and what it does where there is room (`named`); a click shows the task beside the chat, a second one hides it. */
export function TaskStateButton({ taskId, named = false }: { taskId: string; named?: boolean }) {
  const t = useT();
  const task = useTasks((s) => s.tasks[taskId]);
  const chats = useTaskChats(taskId);
  const open = useNav((s) => s.peekTaskId === taskId);
  useEffect(() => ensureTask(taskId), [taskId]);
  const state = taskRowState(
    task,
    chats.some((th) => isWorking(th.state)),
    t,
  );
  return (
    <Button
      size="sm"
      variant="secondary"
      className={open ? "chat__taskbtn is-on" : "chat__taskbtn"}
      title={t(open ? "tasks.header.hide" : "tasks.header.show")}
      aria-pressed={open}
      leadingIcon={<Icons.ListChecks size={14} />}
      onClick={() => (open ? nav.set({ peekTaskId: undefined }) : go.task(taskId))}
    >
      {named && <span className="chat__tasksee">{t(open ? "tasks.header.hide" : "tasks.header.show")}</span>}
      <span className={`routinerow__state is-${state.tone}`}>
        <span className="routinerow__dot" />
        {state.label}
      </span>
    </Button>
  );
}

/** Under a task chat's title: "Task" (its name when the chat is one of its stages), whose session this is (the others one pick away) and who works the task. */
export function TaskCrumb({ thread, taskId }: { thread: Thread; taskId: string }) {
  const t = useT();
  const agents = useShownAgents();
  const chats = useTaskChats(taskId);
  const engineLabel = useEngineLabels();
  const said = useSaid(chats);
  const name = (th: Thread) => (th.engine ? engineLabel(th.engine) : (agents[th.agent_ids[0] ?? ""]?.name ?? th.title));
  const who = [...new Set(chats.map(name))];
  const task = useTasks((s) => s.tasks[taskId]);
  return (
    <>
      <span className="chat__crumbtask">{(thread.stage && task?.title) || t("tasks.header.task")}</span>
      {who.length > (thread.stage ? 1 : 0) && <span className="chat__taskwho">{who.join(", ")}</span>}
      <Menu
        align="start"
        className="tasksess__menu"
        trigger={
          <Button size="sm" variant="outline" className="chat__sessions" trailingIcon={<Icons.ChevronDown size={12} />}>
            {t("tasks.header.session", { name: name(thread) })}
          </Button>
        }
        items={[
          { type: "label", label: t("tasks.header.sessions") },
          ...chats.map((th) => ({
            label: (
              <span className="tasksess">
                <span className="tasksess__name">{th.stage ? th.title : name(th)}</span>
                <span className="tasksess__said">
                  {said(th)
                    .split("\n")
                    .find((l) => l.trim()) ?? t("tasks.header.noWords")}
                </span>
              </span>
            ),
            icon: <ThreadAvatar thread={th} agent={agents[th.agent_ids[0] ?? ""]} size={20} slot={22} />,
            shortcut: shortWhen(th.updated_at),
            checked: th.id === thread.id,
            onSelect: () => go.thread(th.id),
          })),
        ]}
      />
    </>
  );
}
