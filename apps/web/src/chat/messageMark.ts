import type { Message, Task } from "@apx/protocol";

/** A later decision in the same turn must not hide an earlier, still open one. */
export function messageMark(message: Message, last: boolean, tasks: Record<string, Task>) {
  let text = "";
  let card: { pending: boolean; title: string } | undefined;
  for (const p of message.parts) {
    if (p.type === "text") text += p.text;
    if (card?.pending) continue;
    if (p.type === "input") card = { pending: p.state === "pending", title: p.prompt };
    if (p.type === "work_offer") card = { pending: p.state === "offered", title: p.title };
    if (p.type === "task") {
      const task = tasks[p.task_id];
      card = { pending: task?.state === "open" && !!task.proposed, title: p.title };
    }
    if (p.type === "choices") card = { pending: last, title: "" };
  }
  const words = card?.title || text;
  return {
    tone: card ? (card.pending ? "waiting" : "settled") : message.author.kind === "user" ? "owner" : "reply",
    excerpt: words.trim().replace(/\s+/g, " ").slice(0, 132),
    width: Math.min(8, 5 + Math.round(Math.sqrt(Math.max(text.length, words.length) / 100))),
  } as const;
}
