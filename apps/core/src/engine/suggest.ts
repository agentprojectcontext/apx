// The reply a supervised contact would get, drafted and not sent: the same sealed prompt as their
// turns (who they are, the owner's rules) over their chat, and a few look-ups where the owner lets everyone be answered
// with them (draft-tools.ts). The owner decides what goes out (channels/suggestions.ts).
import type { AgentRecord } from "../domain/agents.ts";
import { isCliRef } from "../domain/refs.ts";
import type { Store } from "../domain/store.ts";
import { chatChoice } from "../domain/task-session.ts";
import { candidates, modelSettings } from "../models/choice.ts";
import type { Llm } from "../providers/llm.ts";
import type { ChatItem } from "../providers/types.ts";
import type { ScopedThread } from "../tools/types.ts";
import { toSpec } from "../tools/types.ts";
import { attentionLines } from "./attention-tools.ts";
import { audienceOf, contactPrompt } from "./audience.ts";
import { DRAFT_ROUNDS, type DraftLookup, draftRunner, draftToolsOf } from "./draft-tools.ts";
import { project } from "./history.ts";

/** Less history than a turn: a draft answers the last few messages, not a long task. */
const DRAFT_HISTORY_CHARS = 30_000;
const DRAFT_TIMEOUT_MS = 90_000;
/** The same when it may look things up first. */
const LOOKUP_TIMEOUT_MS = 240_000;

export type Draft = { text: string; model: string };

/** A public comment to answer, in its post's chat: the platform's id for it and who wrote it. */
export type CommentToAnswer = { id: string; person: string };

export function createDrafter(deps: {
  store: Store;
  llm: Llm;
  /** API models for an agent whose own runs on a CLI (the auxiliary chain), so a draft never needs a whole turn. */
  fallbackModels: (agentId: string) => string[];
  /** What a draft may look up; none, it is written from the chat alone. */
  lookup?: DraftLookup;
}) {
  const { store, llm } = deps;

  /** The agent's own models, as its turns in this chat would pick them; the API ones only. */
  function modelsFor(threadId: string, agent: AgentRecord, said: string): string[] {
    const settings = modelSettings(store);
    const chosen = chatChoice(store, threadId) ?? agent.model_choice ?? settings.defaultChoice();
    const refs = candidates(chosen, settings.router(), {
      text: said,
      context_chars: 0,
      has_image: false,
      channel: store.threads.get(threadId)?.channel?.id ?? "app",
      trigger: "channel",
      agent_kind: agent.kind,
    }).filter((r) => !isCliRef(r));
    return refs.length ? refs : deps.fallbackModels(agent.id);
  }

  /**
   * Throws when no model answered; `text` is empty when the model said nothing needs an answer.
   */
  async function draft(
    threadId: string,
    agentId: string,
    signal?: AbortSignal,
    comment?: CommentToAnswer,
  ): Promise<Draft> {
    const chat = store.threads.get(threadId);
    // A post's chat is nobody's own: its reply is for who wrote the comment, with what the owner set for them.
    const thread =
      comment && chat?.channel ? { ...chat, channel: { ...chat.channel, person_id: comment.person } } : chat;
    const agent = store.agents.get(agentId);
    if (!thread || !agent) throw new Error("the chat or its agent is gone");
    const audience = audienceOf(store, thread);
    if (audience.kind !== "contact" || audience.room) throw new Error("only a contact's chat gets drafts");
    const lang = store.settings.get("owner_language") || "es";
    const { items } = project(
      store.modelLog.list(threadId),
      DRAFT_HISTORY_CHARS,
      store.threads.context(threadId).compaction,
    );
    const history = plain(items);
    const models = modelsFor(threadId, agent, String(history.at(-1)?.content ?? ""));
    if (!models.length) throw new Error("no model API is set up for this agent");
    const scoped = thread as ScopedThread;
    const { tools, web } = draftToolsOf(store, deps.lookup, scoped, agentId);
    const limit = AbortSignal.timeout(tools.length ? LOOKUP_TIMEOUT_MS : DRAFT_TIMEOUT_MS);
    const stop = signal ? AbortSignal.any([signal, limit]) : limit;
    const run = draftRunner(scoped, agent, tools, stop);
    const messages: ChatItem[] = [
      { role: "system", content: contactPrompt(agent, audience, lang, web, attentionLines(tools)) },
      ...history,
      { role: "user", content: comment ? commentNote(comment.id, audience.name) : messageNote(audience.name) },
    ];
    for (let round = 1; ; round++) {
      const r = await llm.complete({
        models,
        messages,
        tools: tools.map(toSpec),
        signal: stop,
        cacheKey: threadId,
      });
      if (r.usage) store.auxCalls.add({ purpose: "suggestion", thread_id: threadId }, r.model, r.usage);
      const text = typeof r.message.content === "string" ? r.message.content.trim() : "";
      if (!r.message.tool_calls?.length || !tools.length) return { text, model: r.model };
      // Words beside a call are the model talking to itself, not the reply.
      if (round >= DRAFT_ROUNDS) throw new Error("it kept looking things up and wrote no reply");
      messages.push(...(await run(r.message)));
      if (round === DRAFT_ROUNDS - 1) messages.push({ role: "user", content: ENOUGH });
    }
  }

  return { draft };
}

const ENOUGH = "<system_note>\nNo more look-ups: write the reply now, with what you have.\n</system_note>";

const messageNote = (name: string) =>
  `<system_note>\nWrite the message you would send ${name} now, answering their latest messages above. Your owner reads it before it goes out. Write only the message itself, as you would send it; nothing else.\n</system_note>`;

const commentNote = (id: string, name: string) =>
  `<system_note>\nWrite the public reply to comment #${id} above, which ${name} wrote, and to no other. Your owner reads it and publishes it as it is: write only its words, with no id, no label and no quotes. If it needs no reply, answer SKIP. If you cannot answer it with what you have here, answer "REVIEW: " and why, in one line for your owner.\n</system_note>`;

/**
 * The chat as words only: tool calls and results of earlier turns stay out (a call with no tools offered would be
 * refused by some providers), and an assistant turn that only called tools leaves nothing.
 */
function plain(items: ChatItem[]): ChatItem[] {
  return items.flatMap((m): ChatItem[] => {
    if (m.role === "user") return [m];
    if (m.role === "assistant") return m.content ? [{ role: "assistant", content: m.content }] : [];
    return [];
  });
}
