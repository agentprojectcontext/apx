import type { Result, TaskAsked, TaskWaiting } from "@apx/protocol";
import { client } from "./client.ts";
import { data } from "./state.ts";

/** A task's history, chats, consults, subtasks and usage, loaded with its panel. */
export type TaskDetail = Omit<Result<"tasks.get">, "task" | "comments" | "comments_truncated" | "waiting"> & {
  /** What it waits on the owner for; left out when it could not be read, which is not the same as nothing. */
  waiting?: TaskWaiting[];
  load_error?: boolean;
  original_requests?: TaskAsked[];
};

export async function taskDetail(task: string): Promise<TaskDetail> {
  try {
    const {
      task: _t,
      comments: _comments,
      comments_truncated: _truncated,
      talk,
      ...detail
    } = await client.call("tasks.get", { task });
    // The chat list holds the latest ones only: this one may be older, and the task shows it all the same.
    if (talk) data.set((s) => (s.threads[talk.id] ? {} : { threads: { ...s.threads, [talk.id]: talk } }));
    return {
      ...detail,
      ...(talk ? { talk } : {}),
      ...(_t?.asked?.length ? { original_requests: _t.asked } : {}),
      stages: detail.stages ?? [],
      contact_updates: detail.contact_updates ?? [],
      attachments: detail.attachments ?? [],
      consults: detail.consults ?? [],
      subtasks: detail.subtasks ?? [],
      usage: detail.usage ?? [],
    };
  } catch {
    return {
      stages: [],
      events: [],
      sessions: [],
      consults: [],
      subtasks: [],
      usage: [],
      attachments: [],
      contact_updates: [],
      load_error: true,
    };
  }
}
