// From Home, work apart starts when the owner asked for it and is asked on a card when they did not: one decision
// shared by start_session, task_create and delegate (DECISIONS.md#d-322).
import type { WorkOffer } from "@apx/protocol";
import { asksSeparateWork } from "../domain/separate-work.ts";
import { newId } from "../domain/sql.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrderRun, ownerOrderWords, ownerSaid, ownerWordsOf } from "../domain/task-asked.ts";
import { isDoItHere, type OfferAt, offersIn, sameWork, setOffer, workOfferPrefs } from "../domain/work-offers.ts";
import type { ToolContext } from "./types.ts";

/** The work a call reaches for, as its card shows it. */
export type Draft = Omit<WorkOffer, "type" | "offer_id" | "state" | "thread_id">;

type Ctx = Pick<ToolContext, "agent" | "thread" | "run" | "untrusted" | "upsertPart">;

/** What the agent reads when a card now asks the owner. */
const OFFERED =
  "offered: a card in this chat asks the owner whether to start this apart or do it here. Say so in one line and stop.";
/** The owner keeps this kind of work in the chat ("Don't ask again" with Do it here). */
const KEEP_HERE = "not started: the owner wants this done here. Do it in this chat.";
/** The owner answered this card with Do it here. */
const CHOSE_HERE = "not started: the owner chose to do this here. Do it in this chat.";
const WAITS = "already offered: its card waits for the owner. Do not offer it again; say so in one line and stop.";

/** The owner's words in the order this turn carries ask for work apart or name another agent. */
function askedApart(store: Store, ctx: Pick<Ctx, "agent" | "run">): boolean {
  const order = ownerOrderRun(store, ctx.run.id);
  if (!order) return false;
  // "Do it here" on a card is never an ask, even with a title that names an agent.
  const words = ownerOrderWords(store, order).filter((w) => !isDoItHere(w));
  if (!words.length) return false;
  const others = store.agents
    .list()
    .filter((a) => a.id !== ctx.agent.id)
    .flatMap((a) => [a.name, a.slug ?? ""]);
  return asksSeparateWork(words, others);
}

/**
 * What the owner kept with "Don't ask again"; always start never covers a turn that read outside content or follows
 * no order of theirs (DECISIONS.md#d-266).
 */
function kept(store: Store, ctx: Ctx, kind: Draft["kind"]): "start" | "offer" | "here" {
  const choice = workOfferPrefs(store)[kind];
  if (choice === "here") return "here";
  if (choice === "start" && ownerOrderRun(store, ctx.run.id) && !ctx.untrusted()) return "start";
  return "offer";
}

/** A plain yes: "sí", "si," or "si" alone, "dale", "ok", "arrancala", "go ahead"; never "Do it here". */
const YES =
  /^\s*(sí(?![\p{L}\p{N}])|sip\b|si\s*([,.!]|$)|(dale|ok|okay|okey|listo|bueno|de una|arranca(la|lo)?|empeza(la|lo)?|yes|yeah|yep|sure|go ahead|start it)\b)/u;
/** Words that turn a yes into a condition or a no ("ok, pero hacelo acá", "bueno, no"). */
const BUT = /\b(no|pero|aca|aqui|here)\b/u;

/** Words that are a plain yes to start something. */
export function saysYes(text: string): boolean {
  const words = text.normalize("NFC").toLowerCase();
  const plain = words.normalize("NFD").replace(/\p{M}/gu, "");
  if (BUT.test(plain)) return false;
  return YES.test(words) || YES.test(plain);
}

/** The owner's own words in this turn say yes. Only an open card makes it a yes to something (DECISIONS.md#d-322). */
function saidYes(store: Store, runId: string): boolean {
  if (!ownerSaid(store, runId)) return false;
  return saysYes(ownerWordsOf(store, runId).at(-1)?.text ?? store.runs.get(runId)?.input?.text ?? "");
}

/** The seq of the owner's message before the one this turn answers: cards after it belong to this exchange. */
function exchangeStart(store: Store, ctx: Pick<Ctx, "thread" | "run">): number {
  const origin = ctx.run.input?.origin;
  const id = origin && "message_id" in origin && typeof origin.message_id === "string" ? origin.message_id : undefined;
  const own = id ? store.messages.get(id) : undefined;
  return store.messages.ownerBefore(ctx.thread.id, own?.seq)?.seq ?? 0;
}

export type HomeDecision =
  | { way: "start"; open?: OfferAt | undefined }
  | { way: "offer" }
  | { way: "done"; result: string };

/**
 * From Home: start (asked now, the owner's yes in words to its card still open, or kept as always start), offer it on
 * a card, or what the agent reads instead (done here, already offered or started).
 */
export function homeDecision(store: Store, ctx: Ctx, draft: Draft): HomeDecision {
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
  if (open && open.message.run_id !== ctx.run.id && saidYes(store, ctx.run.id)) return { way: "start", open };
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
export function onlyCard(store: Store, ctx: Pick<Ctx, "agent" | "thread" | "run">, kind: Draft["kind"]): boolean {
  if (ctx.thread.kind !== "home" || askedApart(store, ctx)) return false;
  if (workOfferPrefs(store)[kind] === "start") return false;
  const open = offersIn(store, ctx.thread.id).some((o) => o.part.kind === kind && o.part.state === "offered");
  return !(open && saidYes(store, ctx.run.id));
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
export function cardStarted(store: Store, open: OfferAt | undefined, thread: string): void {
  if (open) setOffer(store, open, { state: "started", thread_id: thread });
}

/** A work's title from its brief: the first line, cut short. */
export const briefTitle = (brief: string, max = 120): string => {
  const line = brief.trim().split("\n")[0]?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * Starting work whose open card in the chat is an earlier task card: the owner's yes accepts that task, as its button
 * does, instead of opening a session beside it. Undefined when the card is not one.
 */
export async function acceptTaskCard(
  store: Store,
  ctx: Pick<ToolContext, "call">,
  open: OfferAt | undefined,
): Promise<string | undefined> {
  if (open?.part.kind !== "task" || !open.part.task_id) return undefined;
  const t = await ctx.call("tasks.update", { task: open.part.task_id, proposed: false });
  cardStarted(store, open, t.thread_id);
  return `accepted ${t.id}: ${t.assignee ? `${t.assignee} works it in its chat; its result is told here` : "saved"}. Do not do this work here.`;
}
