// Where a notice leads, the same in every app: what it is about, so tapping it lands where it is answered or fixed.

type Notice = { kind: string; ref?: string | undefined; thread_id?: string | undefined };

export type NoticeTarget =
  | { open: "task"; task: string }
  | { open: "thread"; thread: string }
  /** A project whose files wait for the owner to pick a version. */
  | { open: "folder"; project: string }
  /** Someone who waits to be let in, by their code. */
  | { open: "pairing"; code: string }
  | { open: "phone"; ref: string }
  | { open: "place"; place: "tasks" | "routines" | "channels" | "computers" }
  /** Reading it is all there is to do. */
  | { open: "nothing" };

const PLACES = { task: "tasks", due: "tasks", routine: "routines", channel: "channels", run: "computers" } as const;

/** The task a notice is about: its ref is the task's id, alone or after why it is told ("review:", "stuck:", "ended:", "work:"). */
export function noticeTask(n: Pick<Notice, "kind" | "ref">): string | undefined {
  const [, why, id] = /^(?:(review|stuck|ended|work):)?(task_.+)$/.exec(n.ref ?? "") ?? [];
  const about = n.kind === "task" || n.kind === "due" || (n.kind === "run" && why === "work");
  return about ? id : undefined;
}

/** The calendar series a reminder is about, which the owner can stop being reminded of. */
export function noticeEvent(n: Pick<Notice, "kind" | "ref">): string | undefined {
  return n.kind === "due" && n.ref?.startsWith("event:") ? n.ref.slice(6) || undefined : undefined;
}

const after = (ref: string | undefined, prefix: string) => (ref?.startsWith(prefix) ? ref.slice(prefix.length) : "");

export function noticeTarget(n: Notice): NoticeTarget {
  const task = noticeTask(n);
  if (task) return { open: "task", task };
  if (noticeEvent(n)) return { open: "nothing" };
  if (after(n.ref, "alarm:")) return n.thread_id ? { open: "thread", thread: n.thread_id } : { open: "nothing" };
  const project = n.kind === "agent" && after(n.ref, "agent-folder:");
  if (project) return { open: "folder", project };
  if (n.kind === "agent" && n.ref && /^phone-link:[a-f0-9]{64}$/.test(n.ref)) return { open: "phone", ref: n.ref };
  const code = n.kind === "channel" && after(n.ref, "pairing:");
  if (code) return { open: "pairing", code };
  if (n.kind === "task" || n.kind === "due") return { open: "place", place: "tasks" };
  if (n.thread_id) return { open: "thread", thread: n.thread_id };
  const place = Object.hasOwn(PLACES, n.kind) ? PLACES[n.kind as keyof typeof PLACES] : undefined;
  return place ? { open: "place", place } : { open: "nothing" };
}
