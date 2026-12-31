// What a drafted reply may look up before it is written: the web, where its channel lets everyone, and the owner's
// services anyone may read. Nothing that changes, asks or is about one person. See DECISIONS.md#d-363
import type { AgentRecord } from "../domain/agents.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import type { AssistantItem, ChatItem } from "../providers/types.ts";
import { cap } from "../tools/result.ts";
import type { ScopedThread, Tool, ToolContext } from "../tools/types.ts";
import { attentionTools, type GrantedService } from "./attention-tools.ts";
import { audienceOf, sealedWeb } from "./audience.ts";

/** Model calls one draft may make: what it looks up and the words at the end. */
export const DRAFT_ROUNDS = 6;
const CALLS_PER_DRAFT = 10;
const CALL_MS = 45_000;

export type DraftLookup = { web: Tool[]; granted: GrantedService };

/** The tools one chat's draft has now. */
export function draftToolsOf(
  store: Store,
  lookup: DraftLookup | undefined,
  thread: ScopedThread,
  agentId: string,
): { tools: Tool[]; web: boolean } {
  if (!lookup) return { tools: [], web: false };
  const audience = audienceOf(store, thread);
  const web = sealedWeb(store, audience, { kind: "channel", role: "contact" } as Parameters<typeof sealedWeb>[2]);
  const services = attentionTools(store, lookup.granted, thread, agentId, undefined, true);
  return { tools: [...(web ? lookup.web : []), ...services], web };
}

/** Runs what one answer of the model asked for, and gives back what it reads next. */
export function draftRunner(thread: ScopedThread, agent: AgentRecord, tools: readonly Tool[], signal: AbortSignal) {
  let calls = 0;
  const one = async (name: string, raw: string): Promise<string> => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) return `error: there is no tool "${name}" here`;
    if (++calls > CALLS_PER_DRAFT) return "error: no more look-ups in this reply. Write it with what you have.";
    let given: unknown;
    try {
      given = JSON.parse(raw || "{}");
    } catch {
      return "error: the arguments are not valid JSON";
    }
    if (!given || typeof given !== "object" || Array.isArray(given)) return "error: the arguments must be an object";
    const parsed = tool.parse(given as Record<string, unknown>);
    if (!parsed.ok) return `error: ${parsed.error}`;
    // Everything here comes from someone else's words, and nobody is there to say yes.
    if (tool.confirm(parsed.args) !== "never")
      return "error: that needs your owner's yes, which a draft cannot ask for. Try a plain address, without parameters.";
    const within = AbortSignal.any([signal, AbortSignal.timeout(Math.min(tool.deadlineMs ?? CALL_MS, CALL_MS))]);
    const ctx = { agent, thread, run: { id: `draft:${thread.id}` }, signal: within } as unknown as ToolContext;
    try {
      const out = await tool.run(parsed.args, ctx);
      return cap(typeof out === "string" ? out : JSON.stringify(out));
    } catch (error) {
      if (signal.aborted) throw error;
      return `error: ${errorMessage(error)}`;
    }
  };
  return async (message: AssistantItem): Promise<ChatItem[]> => {
    const results: ChatItem[] = [message];
    for (const call of message.tool_calls ?? [])
      results.push({
        role: "tool",
        tool_call_id: call.id,
        content: await one(call.function.name, call.function.arguments),
      });
    return results;
  };
}
