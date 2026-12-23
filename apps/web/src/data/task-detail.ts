import type { Result, TaskAsked } from "@apx/protocol";
import { client } from "./client.ts";

/** A task's history, chats, consults, subtasks and usage, loaded with its panel. */
export type TaskDetail = Omit<Result<"tasks.get">, "task" | "comments" | "comments_truncated"> & {
  load_error?: boolean;
  original_requests?: TaskAsked[];
};

export async function taskDetail(task: string): Promise<TaskDetail> {
  try {
    const {
      task: _t,
      comments: _comments,
      comments_truncated: _truncated,
      ...detail
    } = await client.call("tasks.get", { task });
    return {
      ...detail,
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
