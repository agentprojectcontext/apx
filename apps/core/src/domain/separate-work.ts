// Work apart from the chat (another agent, a task, a session, a fan-out) is the owner's call: the super-agent offers it
// unless they asked for it. See DECISIONS.md#d-322.
import { asksSeparateWork } from "./owner-intent.ts";
import type { Store } from "./store.ts";
import { ownerOrderRun, ownerOrderWords } from "./task-asked.ts";
import { isDoItHere } from "./work-offers.ts";

/** The owner's words in the order `runId` carries on ask for work apart, or give it to another of their agents. */
export function askedApart(store: Store, agentId: string, runId: string): boolean {
  const others = store.agents.list().filter((a) => a.id !== agentId);
  return asksSeparateWork(
    ownerOrderWords(store, runId),
    others.map((a) => a.name),
  );
}

/**
 * Whether the super-agent, carrying on the owner's order in `runId`, must offer work apart instead of starting it: the
 * owner's words in that order did not ask for another agent, a task, a session or parallel work. Routines, Flows,
 * background checks and tasks it was given keep their way: no owner's order is up their chain.
 */
export function offerFirst(store: Store, agentId: string, runId: string): boolean {
  if (store.agents.get(agentId)?.kind !== "secretary") return false;
  if (!ownerOrderRun(store, runId)) return false;
  return !askedApart(store, agentId, runId);
}

/** What the super-agent reads when it reached for work apart the owner did not ask for. */
export const OFFER_INSTEAD =
  "not started: the owner did not ask for another agent, a task or a session. Do it yourself here, or offer it: start_session for a session or task_create for a task (with its assignee), with propose:true, puts a card in this chat for them to accept; say so in one line. Even if they just said yes to an offer in words, propose it: its card is what they accept.";

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Words that ask for a task, a to-do or a reminder (accents stripped, lower case). */
const ASKS_TASK = /\b(tareas?|tasks?|pendientes?|to-?dos?|recordatorios?|reminders?)\b/;

/** The owner's words ask for a task in so many words; their "Do it here" on a card never does. */
const asksForTask = (words: string[]): boolean => ASKS_TASK.test(plain(words.filter((w) => !isDoItHere(w)).join("\n")));

/** What a task names that decides whether Home makes it. */
type TaskShape = {
  project_id?: string | undefined;
  assignee?: string | null | undefined;
  due_at?: string | undefined;
  remind_at?: string | undefined;
  start_at?: string | undefined;
  active_until?: string | undefined;
  person?: string | undefined;
  owed_by?: string | undefined;
  kind?: string | undefined;
  place?: unknown;
  proposal_intent?: string | undefined;
};

/**
 * What a task is for when nobody asked for one: a date or a delivery someone tracks, a promise, an errand with its
 * place, or a note saved without starting work.
 */
const tracked = (s: TaskShape): boolean =>
  Boolean(s.due_at || s.remind_at || s.start_at || s.active_until || s.person || s.owed_by) ||
  s.kind === "commitment" ||
  (s.kind === "errand" && Boolean(s.place)) ||
  s.proposal_intent === "capture";

/** What the super-agent reads when, from Home, it reached for a task with no project the owner did not ask for. */
const HOME_REFUSES_TASK =
  "not created: from Home a task is for a date or a delivery to track, or when the owner asks for one. Do it here; for work apart call start_session with owner:true.";

type HomeCtx = { thread: { kind: string }; run: { id: string } };

/** The owner's words in the order this turn carries ask for a task. */
const homeAskedTask = (store: Store, ctx: HomeCtx): boolean => asksForTask(ownerOrderWords(store, ctx.run.id));

/**
 * What Home does with a task the super-agent reached for (DECISIONS.md#d-322): a task when the owner asked for one in
 * words or it has a date or a delivery to track; otherwise a project's work is the owner's session there, and work with
 * no project is refused with what to do instead. Outside Home a task is a task.
 */
export function homeTaskWay(store: Store, ctx: HomeCtx, shape: TaskShape): "task" | "session" | { refused: string } {
  if (ctx.thread.kind !== "home" || homeAskedTask(store, ctx)) return "task";
  if (shape.project_id) return tracked(shape) ? "task" : "session";
  // With no project only a reminder or a commitment nobody is assigned to.
  return !shape.assignee && tracked(shape) ? "task" : { refused: HOME_REFUSES_TASK };
}

/** From Home, the refusal for a task with no project the owner did not ask for; undefined when it may be made. */
export function homeRefusesTask(store: Store, ctx: HomeCtx, shape: TaskShape): string | undefined {
  if (shape.project_id) return undefined;
  const way = homeTaskWay(store, ctx, shape);
  return typeof way === "object" ? way.refused : undefined;
}
