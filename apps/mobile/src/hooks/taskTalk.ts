import { newChatThread, parseNewChat } from "../chat/newChat";
import { talkOf } from "../tasks/talkOf";
import type { TaskDetail } from "./useTaskDetail";
import type { Task, Thread, Workspace } from "./useWorkspace";

/** The chat a task is written in now, and who reads it; `own`: it is who works it (DECISIONS.md#d-355). */
export type TaskTalk = { thread: Thread; own: boolean; name: string };

const latest = (threads: Thread[]) =>
  threads.reduce<Thread | undefined>((a, b) => (a && (a.created_at ?? "") >= (b.created_at ?? "") ? a : b), undefined);

export function taskTalk(
  task: Task,
  data: Pick<Workspace, "threads" | "agents">,
  detail?: Pick<TaskDetail, "primary_session"> | undefined,
): TaskTalk | undefined {
  const boss = data.agents.find((agent) => agent.kind === "secretary")?.id;
  const about = latest(data.threads.filter((chat) => chat.about_task === task.id));
  // Until the task is read, the latest one its agent worked it in.
  const work =
    detail?.primary_session ??
    latest(data.threads.filter((chat) => chat.task_id === task.id && !chat.engine && !chat.parent_id));
  const at = talkOf(task, { work, about, boss });
  if (!at) return undefined;
  const fresh = parseNewChat(at.id);
  const thread = fresh
    ? newChatThread(fresh, task.title)
    : (data.threads.find((chat) => chat.id === at.id) ?? (work?.id === at.id ? work : about));
  if (!thread) return undefined;
  const agent = data.agents.find((item) => item.id === thread.agent_ids[0]);
  return { thread, own: at.own, name: agent?.name ?? "APX" };
}
