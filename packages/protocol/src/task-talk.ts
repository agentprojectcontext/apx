/** What they read of a task: the core's, and the phone's own copy of it. */
type Stands = {
  state: string;
  status: string;
  proposed?: boolean | undefined;
  paused_at?: string | undefined;
  view?: string | undefined;
  chats?: number | undefined;
};

/**
 * Whether the owner's words go to who works it, in its own chat: always, but for a proposal nobody took yet. The core
 * has the last word (DECISIONS.md#d-355).
 */
export const takesWords = (task: Pick<Stands, "proposed">): boolean => !task.proposed;

/**
 * Why nobody is on an open task: the owner stopped it, it starts later, its agent left it for another time, or nobody
 * began it. Undefined while someone is on it or it waits for the owner.
 */
export type TaskRest = "stopped" | "later" | "left" | "unbegun";
export function restOf(task: Stands): TaskRest | undefined {
  if (task.state !== "open" || task.proposed) return undefined;
  if (task.paused_at || task.view === "paused") return "stopped";
  if (task.view === "scheduled") return "later";
  if (task.view === "queued") return (task.chats ?? 0) > 0 ? "left" : "unbegun";
  return undefined;
}

/**
 * What the owner's words do besides being read: they let a stopped task go on, begin one, send a delivery back to work,
 * or only get an answer once it ended. Undefined where they are simply heard.
 */
export function wordsDo(task: Stands): "resume" | "begin" | "rework" | "ask" | undefined {
  if (task.state !== "open") return "ask";
  const rest = restOf(task);
  if (rest) return rest === "stopped" || rest === "left" ? "resume" : "begin";
  return task.status === "review" && !task.proposed ? "rework" : undefined;
}
