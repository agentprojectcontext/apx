import { createHash } from "node:crypto";
import type { ChatContinuation } from "@apx/protocol";
import { worksForOwner } from "./owner-work.ts";
import type { Store } from "./store.ts";
import { taskMode } from "./task-session.ts";

/** Chats an agent can return to later; a voice request stays open as a chat the owner reads and types in. */
export const FOLLOWUP_CHAT_KINDS: readonly string[] = ["home", "agent", "loose", "code", "channel", "call"];

export function continuationAuthority(store: Store, threadId: string, agentId: string): string | undefined {
  return fingerprint(store, threadId, agentId, false);
}

/**
 * The follow-up may still run as saved. One saved before the narrower fingerprint matches the whole agent and project
 * rows it was taken from, and is stamped anew (HISTORY.md#followup-fingerprint; drop after 2.20, waits last 7 days).
 */
export function continuationAuthorized(store: Store, item: ChatContinuation, saved: string | undefined): boolean {
  const now = continuationAuthority(store, item.thread_id, item.agent_id);
  if (!now || !saved) return false;
  if (now === saved) return true;
  if (legacyContinuationAuthority(store, item.thread_id, item.agent_id) !== saved) return false;
  store.continuations.restamp(item.id, now);
  return true;
}

export function legacyContinuationAuthority(store: Store, threadId: string, agentId: string): string | undefined {
  return fingerprint(store, threadId, agentId, true);
}

function fingerprint(store: Store, threadId: string, agentId: string, legacy: boolean): string | undefined {
  const thread = store.threads.get(threadId);
  const agent = store.agents.get(agentId);
  if (
    !thread ||
    !agent ||
    thread.archived ||
    !FOLLOWUP_CHAT_KINDS.includes(thread.kind) ||
    !worksForOwner(store, thread)
  )
    return;
  if (!thread.agent_ids.includes(agentId) || (agent.project_id && agent.project_id !== thread.project_id)) return;
  const project = thread.project_id ? store.projects.get(thread.project_id) : undefined;
  if (thread.project_id && !project) return;
  const context = store.threads.context(threadId);
  return createHash("sha256")
    .update(
      JSON.stringify({
        // Only what changes what the agent may do: a new model, prompt or personality keeps it (DECISIONS.md#d-301).
        agent: legacy
          ? agent
          : {
              id: agent.id,
              kind: agent.kind,
              project_id: agent.project_id,
              harness: agent.harness,
              autonomy: agent.autonomy,
              rules: agent.rules,
              tools: agent.tools,
              browser_profile: agent.browser_profile,
            },
        project: legacy
          ? project
          : project && {
              id: project.id,
              path: project.path,
              autonomy: project.autonomy,
              read_only_folders: project.read_only_folders,
              parent: project.parent,
              registered: project.registered,
            },
        channel: thread.channel,
        reply_to: context.reply_to,
        project_id: thread.project_id,
        write: thread.write,
        cwd: thread.cwd,
        flow: context.flow_step,
        routine: context.routine_autonomy,
        task_mode: legacy ? undefined : taskMode(store, threadId),
      }),
    )
    .digest("hex");
}

export function continuationNotice(
  store: Store,
  item: ChatContinuation,
  code: string,
  text: string,
  vars: Record<string, string | number> = {},
): void {
  const saved = store.continuations.get(item.id)?.value ?? item;
  const target = saved.run_id ? store.messages.ofRun(item.thread_id, saved.run_id)[0]?.id : undefined;
  const task = saved.condition.kind === "task_done" ? store.tasks.get(saved.condition.task) : undefined;
  const when =
    saved.condition.kind === "time"
      ? saved.condition.at
      : task?.project_id === saved.project_id
        ? (task?.title ?? "")
        : "";
  const part = {
    type: "notice" as const,
    code: "continuation.receipt",
    level: saved.state === "failed" || saved.state === "blocked" ? ("warn" as const) : ("info" as const),
    text,
    vars: {
      ...vars,
      id: saved.id,
      thread: saved.thread_id,
      purpose: saved.purpose,
      state: saved.state,
      condition: saved.condition.kind,
      when,
      expires: saved.expires_at,
      reason: code,
      ...(target ? { target } : {}),
    },
  };
  const receipt = store.messages
    .notices(item.thread_id, "continuation.receipt")
    .find((m) => m.parts.some((p) => p.type === "notice" && p.vars?.id === item.id));
  if (receipt) store.messages.update({ ...receipt, parts: [part] });
  else store.messages.add({ thread_id: item.thread_id, author: { kind: "system" }, parts: [part] });
}

/** The receipt changes where it was asked, often far up the chat: a line at the bottom says the check did not run. */
export function continuationNotRun(store: Store, item: ChatContinuation): void {
  store.messages.add({
    thread_id: item.thread_id,
    author: { kind: "system" },
    parts: [
      {
        type: "notice",
        code: "continuation.notRun",
        level: "warn",
        text: `“${item.purpose}” didn't run: this chat's or agent's access changed. Ask again if you still want it.`,
        vars: { purpose: item.purpose, id: item.id },
      },
    ],
  });
}
