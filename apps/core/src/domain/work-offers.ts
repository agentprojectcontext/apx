// The cards that ask before work apart from Home, and the owner's "Don't ask again" for them (DECISIONS.md#d-322).
import type { Message, Task, WorkOffer, WorkOfferChoice, WorkOfferPrefs } from "@apx/protocol";
import type { ProjectRecord } from "./projects.ts";
import type { RunInput } from "./runs.ts";
import { HOME_THREAD_ID } from "./seed.ts";
import type { Store } from "./store.ts";

export function workOfferPrefs(store: Store): WorkOfferPrefs {
  return store.settings.read("work_offers");
}

/** Saves only the kinds given; the other keeps its choice. */
export function saveWorkOfferPrefs(
  store: Store,
  change: { session?: WorkOfferChoice | undefined; task?: WorkOfferChoice | undefined },
): WorkOfferPrefs {
  const now = workOfferPrefs(store);
  store.settings.write("work_offers", {
    session: change.session ?? now.session,
    task: change.task ?? now.task,
  });
  return workOfferPrefs(store);
}

/** A card where it is: its message and its place among the message's parts. */
export type OfferAt = { message: Message; index: number; part: WorkOffer };

const at = (message: Message): OfferAt[] =>
  message.parts.flatMap((part, index) => (part.type === "work_offer" ? [{ message, index, part }] : []));

/** The cards in a chat's latest messages that carry one, newest first. */
export function offersIn(store: Store, threadId: string, messages = 50): OfferAt[] {
  return store.messages.withPart(threadId, "work_offer", messages).flatMap((m) => at(m).reverse());
}

/** One card by its message and id, as stored now. */
export function offerAt(store: Store, messageId: string, offerId: string): OfferAt | undefined {
  const message = store.messages.get(messageId);
  return message ? at(message).find((o) => o.part.offer_id === offerId) : undefined;
}

/** Changes a card where it is and tells the apps showing it. */
export function setOffer(store: Store, offer: OfferAt, change: Partial<WorkOffer>): WorkOffer {
  const current = offerAt(store, offer.message.id, offer.part.offer_id) ?? offer;
  const part: WorkOffer = { ...current.part, ...change };
  const parts = current.message.parts.map((p, i) => (i === current.index ? part : p));
  store.messages.setPart({ ...current.message, parts }, current.index);
  return part;
}

/** What a proposed task's card shows and starts: the task as it is now (DECISIONS.md#d-322). */
export const taskOffered = (task: Task) => ({
  kind: "task" as const,
  title: task.title,
  agent_id: task.assignee,
  project_id: task.project_id,
  task_id: task.id,
  task_updated_at: task.updated_at,
});

/** What a card offers, as it tells one work from another. */
export type OfferedWork = {
  kind: WorkOffer["kind"];
  title: string;
  hat?: string | undefined;
  agent_id?: string | undefined;
  project_id?: string | undefined;
};

/** The same work offered: same kind, agent, project and title. */
export const sameWork = (a: OfferedWork, b: OfferedWork): boolean =>
  a.kind === b.kind &&
  a.agent_id === b.agent_id &&
  a.project_id === b.project_id &&
  a.title.trim().toLowerCase() === b.title.trim().toLowerCase();

/** The owner's words "Do it here" sends to the chat, in their language. */
export const doItHere = (title: string, language: string): string =>
  language === "en" ? `Do it here: "${title}".` : `Hacelo acá: «${title}».`;

/** Words that are the owner's "Do it here" answer, whatever title the card had. */
export const isDoItHere = (text: string): boolean => /^\s*(Hacelo acá: «.*»\.|Do it here: ".*"\.)\s*$/su.test(text);

/**
 * A task decided on the board settles its card still waiting in Home: accepted shows started, closed shows closed,
 * so no app keeps live buttons on it.
 */
export function settleTaskOffers(store: Store, task: Task): void {
  const decided =
    task.state !== "open"
      ? ({ state: "closed" } as const)
      : task.proposed
        ? undefined
        : ({ state: "started", thread_id: task.thread_id } as const);
  if (!decided) return;
  for (const o of offersIn(store, HOME_THREAD_ID, 200))
    if (o.part.task_id === task.id && o.part.state === "offered") setOffer(store, o, decided);
}

/**
 * The project whose context a Home turn brings in: only the turn the owner started with "Do it here" on a card naming
 * it (DECISIONS.md#d-322), and only while the project is there.
 */
export function projectFocus(
  store: Store,
  thread: { kind: string },
  input: Pick<RunInput, "project_focus"> | undefined,
): ProjectRecord | undefined {
  const id = thread.kind === "home" ? input?.project_focus : undefined;
  return id ? store.projects.get(id) : undefined;
}

/** The project a "Do it here" answer left waiting in this chat, when these are the words it sent. */
export function waitingFocus(store: Store, threadId: string, text: string): string | undefined {
  const waiting = store.threads.context(threadId).project_focus;
  return waiting?.text === text ? waiting.project : undefined;
}

/** The owner's next words in this chat end the wait, theirs or not, so it never reaches a later turn. */
export function dropWaitingFocus(store: Store, threadId: string): void {
  if (store.threads.context(threadId).project_focus) store.threads.mergeContext(threadId, { project_focus: undefined });
}
