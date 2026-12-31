// From Home, work apart starts when the owner asked for it and is asked on a card when they did not: one decision
// shared by start_session, task_create and delegate (DECISIONS.md#d-322).
import type { Task, Thread, WorkOffer } from "@apx/protocol";
import { ownerAccepts, ownerYes, proposalCards } from "../domain/owner-yes.ts";
import { askedApart } from "../domain/separate-work.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrderRun } from "../domain/task-asked.ts";
import { type OfferAt, offersIn, sameWork, setOffer, taskOffered, workOfferPrefs } from "../domain/work-offers.ts";
import type { ToolContext } from "./types.ts";

/** The work a call reaches for, as its card shows it. */
export type Draft = Omit<WorkOffer, "type" | "offer_id" | "state" | "thread_id">;

/** The turn that reaches for the work: what deciding needs of it. */
type Turn = Pick<ToolContext, "agent" | "run" | "untrusted" | "asked"> & { thread: Pick<Thread, "id" | "kind"> };
type Ctx = Pick<ToolContext, "agent" | "thread" | "run" | "untrusted" | "asked" | "upsertPart">;

/** What the agent reads when a card now asks the owner. */
const OFFERED =
  "offered: a card in this chat asks the owner whether to start this apart or do it here. Say so in one line and stop. Only if they had asked for it apart: call again with asked:true, and it starts.";
/** The owner keeps this kind of work in the chat ("Don't ask again" with Do it here). */
const KEEP_HERE = "not started: the owner wants this done here. Do it in this chat.";
/** The owner answered this card with Do it here. */
const CHOSE_HERE = "not started: the owner chose to do this here. Do it in this chat.";
const WAITS =
  "already offered: its card waits for the owner. Do not offer it again; say so in one line and stop. Only if they now ask to start it, in any words: call again with asked:true.";

/**
 * What the owner kept with "Don't ask again"; always start never covers a turn that read outside content or follows
 * no order of theirs (DECISIONS.md#d-266).
 */
function kept(store: Store, ctx: Turn, kind: Draft["kind"]): "start" | "offer" | "here" {
  const choice = workOfferPrefs(store)[kind];
  if (choice === "here") return "here";
  if (choice === "start" && ownerOrderRun(store, ctx.run.id) && !ctx.untrusted()) return "start";
  return "offer";
}

/** The owner's own words in this turn say yes to this card, there before they wrote (DECISIONS.md#d-322). */
function saidYes(store: Store, runId: string, card: OfferAt): boolean {
  const yes = ownerYes(store, runId, [store.agents.get(card.part.agent_id ?? "")?.name ?? ""]);
  return Boolean(yes && card.message.run_id !== runId && card.message.seq < yes.seq);
}

/** The seq of the owner's message before the one this turn answers: cards after it belong to this exchange. */
function exchangeStart(store: Store, ctx: Pick<Turn, "thread" | "run">): number {
  const origin = ctx.run.input?.origin;
  const id = origin && "message_id" in origin && typeof origin.message_id === "string" ? origin.message_id : undefined;
  const own = id ? store.messages.get(id) : undefined;
  return store.messages.ownerBefore(ctx.thread.id, own?.seq)?.seq ?? 0;
}

export type HomeDecision =
  /** `yes`: the owner's yes in words to `open`; without it `open` is only the card this start replaces. */
  { way: "start"; open?: OfferAt | undefined; yes?: true } | { way: "offer" } | { way: "done"; result: string };

/**
 * From Home: start (asked now, the owner's yes in words to its card still open, or kept as always start), offer it on a
 * card, or what the agent reads instead (done here, already offered or started).
 */
export function homeDecision(store: Store, ctx: Turn, draft: Draft): HomeDecision {
  const cards = offersIn(store, ctx.thread.id)
    .filter((o) => sameWork(o.part, draft) || earlierTaskCard(o.part, draft))
    .flatMap((o) => live(store, o));
  const open = cards.find((o) => o.part.state === "offered");
  const latest = cards[0];
  // Started in this very turn: never twice.
  if (latest?.part.state === "started" && latest.message.run_id === ctx.run.id) return startedIn(latest);
  if (askedApart(store, ctx)) return { way: "start", open };
  // An answer stops the same call only in the exchange right after it: the same title weeks later is new work.
  if (latest && latest.part.state !== "offered" && latest.message.seq > exchangeStart(store, ctx)) {
    if (latest.part.state === "here") return { way: "done", result: CHOSE_HERE };
    return startedIn(latest);
  }
  // The owner's yes in words to the card, in a later turn of theirs, starts it as the card's button does.
  if (open && saidYes(store, ctx.run.id, open)) return { way: "start", open, yes: true };
  const choice = kept(store, ctx, draft.kind);
  if (choice === "start") return { way: "start", open };
  if (choice === "here") return { way: "done", result: KEEP_HERE };
  return open ? { way: "done", result: WAITS } : { way: "offer" };
}

/**
 * A project's work now offered as a session was offered as a task before (DECISIONS.md#d-322): that task card, still in
 * the chat, stands for the same work, whoever was on it.
 */
const earlierTaskCard = (card: WorkOffer, draft: Draft): boolean =>
  draft.kind === "session" &&
  card.kind === "task" &&
  Boolean(draft.project_id) &&
  card.project_id === draft.project_id &&
  card.title.trim().toLowerCase() === draft.title.trim().toLowerCase();

const startedIn = (o: OfferAt): HomeDecision => ({
  way: "done",
  result: `already started in ${o.part.thread_id}: do not start it again.`,
});

/**
 * Whether a call from Home can only leave a card: not asked apart, no yes in words to an open card, nothing kept as
 * always start. Its card is then the owner's confirmation, so the call needs no other (DECISIONS.md#d-322).
 */
export function onlyCard(
  store: Store,
  ctx: Pick<Ctx, "agent" | "thread" | "run" | "asked">,
  kind: Draft["kind"],
): boolean {
  if (ctx.thread.kind !== "home" || askedApart(store, ctx)) return false;
  if (workOfferPrefs(store)[kind] === "start") return false;
  return !offersIn(store, ctx.thread.id).some(
    (o) => o.part.kind === kind && o.part.state === "offered" && saidYes(store, ctx.run.id, o),
  );
}

/**
 * A task's card as its task stands now: one accepted on the board shows started, one closed while still offered is
 * gone (nothing waits on it any more).
 */
function live(store: Store, o: OfferAt): OfferAt[] {
  if (o.part.state === "closed") return [];
  if (o.part.kind !== "task" || o.part.state !== "offered" || !o.part.task_id) return [o];
  const task = store.tasks.get(o.part.task_id);
  if (task?.state !== "open") return [];
  if (task.proposed) return [o];
  return [{ ...o, part: setOffer(store, o, { state: "started", thread_id: task.thread_id }) }];
}

/** An explicit request for a card, not a start: neither a saved preference nor a yes can turn it into execution. */
export function proposeSession(store: Store, ctx: Ctx, draft: Draft): string {
  const open = offersIn(store, ctx.thread.id).some((o) => o.part.state === "offered" && sameWork(o.part, draft));
  return open ? WAITS : offerCard(ctx, draft);
}

/** Puts the card in the agent's message and returns what the agent reads. */
export function offerCard(ctx: Ctx, draft: Draft): string {
  const offer_id = newId("off");
  ctx.upsertPart((p) => p.type === "work_offer" && p.offer_id === offer_id, {
    type: "work_offer",
    offer_id,
    ...draft,
    state: "offered",
  });
  return OFFERED;
}

/** The card a start answered settles as started, with the chat the work runs in. */
function cardStarted(store: Store, open: OfferAt | undefined, thread: string): void {
  if (open) setOffer(store, open, { state: "started", thread_id: thread });
}

/**
 * What the owner asked for started while a card for it still waited, with no yes to that card: its proposal is dropped,
 * so nothing starts the same work twice, or the session it offered shows as this one.
 */
export async function cardReplaced(
  store: Store,
  ctx: Pick<ToolContext, "call">,
  open: OfferAt | undefined,
  thread: string,
): Promise<void> {
  const task = open?.part.task_id;
  if (!task) return cardStarted(store, open, thread);
  if (store.tasks.get(task)?.proposed)
    await ctx.call("tasks.close", { task, state: "dropped", note: "Replaced by what the owner asked for." });
}

/** A work's title from its brief: the first line, cut short. */
export const briefTitle = (brief: string, max = 120): string => {
  const line = brief.trim().split("\n")[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** A proposal's card in this chat: from Home the one that asks to start it, elsewhere with Accept and Drop. */
export function showProposal(ctx: Ctx, task: Task): string {
  if (ctx.thread.kind === "home" && task.project_id) return offerCard(ctx, taskOffered(task));
  ctx.upsertPart((p) => p.type === "task" && p.task_id === task.id, {
    type: "task",
    task_id: task.id,
    title: task.title,
  });
  return "";
}

/** Whether the owner's words in this turn say yes to this proposal's card in this chat (the core checks it again). */
export const acceptedHere = (
  store: Store,
  ctx: { thread: { id: string }; run: { id: string }; asked?: ToolContext["asked"] },
  task: Task,
): boolean => ownerAccepts(store, { thread_id: ctx.thread.id, run_id: ctx.run.id }, task, ctx.asked === "meant");

/** The agent reached for accepting what the owner's words did not: a card of the task as it is now asks them, once. */
export function askToAccept(store: Store, ctx: Ctx, task: Task): string {
  if (!proposalCards(store, ctx.thread.id, task).length) showProposal(ctx, task);
  return `not accepted: only the owner accepts ${task.id}, with its card in this chat or a yes to it in their next message. Tell them it waits, in one line.`;
}

/**
 * Starting work whose open card in the chat is a task card: the owner's yes accepts that task, as its button does,
 * instead of starting beside it. Undefined when they said no yes to one.
 */
export async function acceptTaskCard(
  store: Store,
  ctx: Ctx & Pick<ToolContext, "call">,
  { open, yes }: { open?: OfferAt | undefined; yes?: true | undefined } = {},
): Promise<string | undefined> {
  const task = yes && open?.part.kind === "task" ? store.tasks.get(open.part.task_id ?? "") : undefined;
  if (!task) return undefined;
  if (!acceptedHere(store, ctx, task)) return askToAccept(store, ctx, task);
  const t = await ctx.call("tasks.update", {
    task: task.id,
    proposed: false,
    proposal_updated_at: task.updated_at,
  });
  cardStarted(store, open, t.thread_id);
  return `accepted ${t.id}: ${t.assignee ? `${t.assignee} works it in its chat; its result is told here` : "saved"}. Do not do this work here.`;
}
