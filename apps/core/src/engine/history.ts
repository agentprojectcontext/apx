// The model's view of a chat's earlier turns: a projection of the model log within a budget that follows the model's
// window. Age does not trim results, so the prefix stays stable until compaction (DECISIONS.md#d-314).
import type { ModelChoice, Thread } from "@apx/protocol";
import { currentQuestionResult } from "../domain/inputs.ts";
import type { LogEntry } from "../domain/model-log.ts";
import { isCliRef } from "../domain/refs.ts";
import type { Store } from "../domain/store.ts";
import { chatChoice } from "../domain/task-session.ts";
import { clearOlderOutput, outputStub } from "../harness/output-trim.ts";
import { modelSettings } from "../models/choice.ts";
import type { AssistantItem, ChatItem } from "../providers/types.ts";
import { contextWindow, type WindowLookup } from "../providers/windows.ts";
import { untrusted } from "../tools/result.ts";
import { memoryHistory } from "./memory-projection.ts";

/** Project the recorded question outcome against the card’s current state without rewriting the log. */
export function visibleHistory(store: Store, thread: Thread, agentId: string) {
  return memoryHistory(store, store.modelLog.list(thread.id), agentId, thread.project_id).map((entry) => {
    const item = entry.item as ChatItem;
    if (!entry.run_id || item.role !== "tool") return entry;
    const content = currentQuestionResult(store.inputs, entry.run_id, item.content);
    return content === item.content ? entry : { ...entry, item: { ...item, content } };
  });
}

/** The history budget when the model's window is not known. */
export const DEFAULT_HISTORY_CHARS = 120_000;
/** The share of a model's window its history may fill: the rest is the prompt, the tools, this turn's work and the answer. */
const HISTORY_SHARE = 0.4;
/** No history is larger than this many tokens, whatever the window: every call reads it again. */
const HISTORY_MAX_TOKENS = 200_000;
/** Characters of a stored item per token, on the safe side for JSON. */
const CHARS_PER_TOKEN = 4;
/** The largest budget any model gets: no view of a chat reaches further back. */
export const MAX_HISTORY_CHARS = HISTORY_MAX_TOKENS * CHARS_PER_TOKEN;

/**
 * How many characters of history a turn on `model` ("provider/model") carries. `window` is the one its provider
 * reported for an earlier call, which stands over the catalog's.
 */
export function historyBudget(
  model: string | undefined,
  window?: number,
  lookup: WindowLookup = contextWindow,
): number {
  const tokens = window ?? (model ? lookup(model) : undefined);
  if (!tokens) return DEFAULT_HISTORY_CHARS;
  return Math.floor(Math.min(tokens * HISTORY_SHARE, HISTORY_MAX_TOKENS) * CHARS_PER_TOKEN);
}

/**
 * The budget of a chat's next turn, known before its model is picked: by the model the chat or its agent is set to,
 * else the one that read the chat last, else the smallest the router may pick.
 */
export function chatHistoryBudget(
  store: Store,
  threadId: string,
  agent: { model_choice?: ModelChoice | undefined },
  lookup: WindowLookup = contextWindow,
): number {
  const settings = modelSettings(store);
  const choice = chatChoice(store, threadId) ?? agent.model_choice ?? settings.defaultChoice();
  const last = store.runs.list(threadId, 20).find((r) => r.harness === "native" && r.model && r.ended_at);
  const set = choice.model && !isCliRef(choice.model) ? choice.model : undefined;
  if (set) return historyBudget(set, last?.model === set ? last.usage?.window : undefined, lookup);
  if (last?.model) return historyBudget(last.model, last.usage?.window, lookup);
  const router = settings.router();
  const refs = [...router.rules.map((r) => r.model), ...router.chain].filter((r) => !isCliRef(r));
  return refs.length ? Math.min(...refs.map((r) => historyBudget(r, undefined, lookup))) : DEFAULT_HISTORY_CHARS;
}

export type Group = { run: string | undefined; items: ChatItem[]; seq: number };

const historySize = (items: readonly ChatItem[]) => items.reduce((n, m) => n + JSON.stringify(m).length, 0);

/**
 * The model's view of earlier turns. Walks back from the newest run until the budget is spent, never splitting a
 * run and leaving every kept run as it was logged; the result always starts at a user item and every tool call has
 * its result.
 */
export function projectHistory(
  entries: LogEntry[],
  budget = DEFAULT_HISTORY_CHARS,
  epoch?: { upto: number; summary: string; untrusted: boolean } | undefined,
): ChatItem[] {
  return project(entries, budget, epoch).items;
}

/** The history and the model log seq it starts at (what is older is out of the model's view). */
export function project(
  entries: LogEntry[],
  budget = DEFAULT_HISTORY_CHARS,
  epoch?: { upto: number; summary: string; untrusted: boolean } | undefined,
): { items: ChatItem[]; from: number } {
  if (!epoch) return walkBack(entries, budget);
  const summary = summaryBlock(epoch);
  const { items, from } = walkBack(
    entries.filter((e) => e.seq > epoch.upto),
    budget - summary.length,
  );
  // The summary rides on the first kept user item: no invented turn, and roles keep alternating.
  const [first, ...rest] = items;
  return {
    items: first?.role === "user" ? [{ ...first, content: `${summary}\n\n${first.content}` }, ...rest] : items,
    from,
  };
}

/** Opens the summary that stands for earlier turns. */
export const SUMMARY_NOTE = "[summary of the earlier conversation in this thread, written by APX when it got long]";

/** A summary of turns that held outside content stays marked untrusted, so the policy does not relax. */
function summaryBlock(epoch: { summary: string; untrusted: boolean }): string {
  const note = SUMMARY_NOTE;
  return epoch.untrusted
    ? `${note}\n${untrusted("conversation_summary", { note: "includes content from outside" }, epoch.summary)}`
    : `${note}\n${epoch.summary}`;
}

/** The log in the groups the history keeps or drops whole: a run's consecutive entries, or one user item. */
export function historyGroups(entries: LogEntry[]): Group[] {
  const groups: Group[] = [];
  for (const e of entries) {
    const last = groups.at(-1);
    const item = e.item as ChatItem;
    // Entries written before runs were recorded carry no run id: each user item starts a group of its own.
    const same = last && last.run === e.run_id && (e.run_id !== undefined || item.role !== "user");
    if (same) last.items.push(item);
    else groups.push({ run: e.run_id, items: [item], seq: e.seq });
  }
  return groups;
}

function walkBack(entries: LogEntry[], budget: number): { items: ChatItem[]; from: number } {
  const groups = historyGroups(entries);
  const kept: ChatItem[][] = [];
  let used = 0;
  let from = Number.POSITIVE_INFINITY;
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i] as Group;
    let items = g.items;
    // The newest turn alone longer than the budget (a long piece of work): its older output is cleared to fit.
    if (!kept.length && historySize(items) > budget) items = clearOlderOutput(items, budget / 2);
    const n = historySize(items);
    if (kept.length > 0 && used + n > budget) break;
    kept.unshift(items);
    used += n;
    from = g.seq;
  }
  return { items: repair(kept.flat()), from };
}

/** A run no view reaches any more, as the store keeps it: long tool output replaced by a stub (store-retention.ts). */
export function pruneOutput(items: ChatItem[]): ChatItem[] {
  const names = new Map<string, string>();
  for (const m of items)
    if (m.role === "assistant") for (const c of m.tool_calls ?? []) names.set(c.id, c.function.name);
  return items.map((m) =>
    m.role === "tool" && m.content.length > 400
      ? { ...m, content: outputStub(names.get(m.tool_call_id) ?? "a tool", m.content.length) }
      : m,
  );
}

/** Starts at a user item; drops results without their call; adds "not run" for calls without a result. */
export function repair(items: ChatItem[]): ChatItem[] {
  let start = 0;
  while (start < items.length && items[start]?.role !== "user") start++;
  const out: ChatItem[] = [];
  let open: AssistantItem | undefined;
  let answered = new Set<string>();
  const close = () => {
    for (const c of open?.tool_calls ?? [])
      if (!answered.has(c.id))
        out.push({ role: "tool", tool_call_id: c.id, content: "not run: the turn was interrupted" });
    open = undefined;
    answered = new Set();
  };
  for (const m of items.slice(start)) {
    if (m.role === "tool") {
      if (open?.tool_calls?.some((c) => c.id === m.tool_call_id) && !answered.has(m.tool_call_id)) {
        answered.add(m.tool_call_id);
        out.push(m);
      }
      continue;
    }
    close();
    out.push(m);
    if (m.role === "assistant" && m.tool_calls?.length) open = m;
  }
  close();
  return out;
}
