// Whether a chat holds nothing but the owner's words and APX's own answers: only from there may an agent's note about
// the owner stand in every chat (DECISIONS.md#d-328). Stricter than `untrusted`, which leaves out what an agent reads
// where it works and what the owner's other agents say, and decides what asks for the owner's OK.
import type { Thread } from "@apx/protocol";
import type { LogEntry } from "../domain/model-log.ts";
import { ownerAsked, type RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import type { ChatItem } from "../providers/types.ts";
import { hasUntrusted } from "../tools/result.ts";
import { SUMMARY_NOTE } from "./history.ts";

/** Tools whose results are APX's, the owner's or the agent's own notes. Any other may bring words from elsewhere. */
const OWN_TOOLS = new Set([
  "remember",
  "recall",
  "forget",
  "plan",
  "ask_owner",
  "notify_owner",
  "chat_followup",
  "alarm",
]);
export const bringsOthersWords = (tool: string): boolean => !OWN_TOOLS.has(tool);

/** The owner's own earlier messages, as chat-recall.ts frames them, without the tool calls made for them. */
const EARLIER_CHATS = /<earlier_chats\b[^>]*>\n((?:(?!<\/earlier_chats>)[\s\S])*)\n<\/earlier_chats>/g;
/** Blocks of a turn's input (context.ts turnBlocks) that hold a project's, a skill's or a task's words. */
const OTHERS_BLOCKS = ["[project for this turn]\n", "[skills for this message]\n", "[about a task]\n"];

/** The team envelope as it is, or inside JSON strings. */
const TEAM = /trust=\\*"team\\*"/;

/** Text a turn is given with only the owner's words and APX's own in it. */
export function ownerText(text: string): boolean {
  if (text.includes(SUMMARY_NOTE) || hasUntrusted(text) || OTHERS_BLOCKS.some((b) => text.includes(b))) return false;
  const rest = text.replace(EARLIER_CHATS, (all, body: string) => (/"(?:title|your_actions)"/.test(body) ? all : ""));
  return !TEAM.test(rest);
}

/**
 * How a turn starts: the owner asked for it and for every earlier one in view, on APX's own harness, and neither its
 * input nor what came before holds anyone else's words. Never in a project's or a task's chat: its AGENTS.md, skills,
 * hats and goal are written by others too. Nor with entries no run wrote (an imported chat, a notice).
 */
export function ownerOnly(
  store: Store,
  o: { run: RunRecord; thread: Thread; entries: readonly LogEntry[]; history: readonly ChatItem[]; input: ChatItem },
): boolean {
  if (o.thread.project_id || o.thread.task_id || o.entries.some((e) => !e.run_id)) return false;
  const askedIn = (id: string) => store.runs.get(store.inputs.get(id)?.run_id ?? "")?.input?.origin;
  const mine = (run: RunRecord | undefined) => ownerAsked(run?.input?.origin, askedIn);
  const before = [...new Set(o.entries.map((e) => e.run_id as string))].map((id) => store.runs.get(id));
  if (!mine(o.run) || !before.every((r) => mine(r) && (r?.harness ?? "native") === "native")) return false;
  return [...o.history, o.input].every((m) => {
    if (m.role === "user") return !m.images?.length && ownerText(m.content);
    if (m.role === "assistant") return !m.tool_calls?.some((c) => bringsOthersWords(c.function.name));
    return ownerText(m.content ?? "");
  });
}
