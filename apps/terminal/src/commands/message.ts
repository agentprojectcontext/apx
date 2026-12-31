// apx message: a coding agent outside APX (Claude Code, Codex…) writes to one of the owner's sessions as itself. The
// message says which app and session sent it, and never speaks as the owner (DECISIONS.md#d-362).
import path from "node:path";
import type { ApxClient } from "@apx/protocol/client";
import { answerOf } from "../mcp-chat.ts";

export type MessageOptions = {
  thread?: string | undefined;
  agent?: string | undefined;
  from?: string | undefined;
  session?: string | undefined;
  detach?: boolean | undefined;
  /** Seconds to wait for the answer. */
  timeout?: string | undefined;
};

const WAIT_S = 300;

/** Who writes, from what the app sets in the commands it runs; an id tells two sessions apart when no name is given. */
export function senderOf(
  env: Record<string, string | undefined>,
  cwd: string,
  o: Pick<MessageOptions, "from" | "session">,
): { name: string; session?: string; place?: string } {
  const app = env.CLAUDECODE
    ? { name: "Claude Code", id: env.CLAUDE_CODE_SESSION_ID }
    : env.CODEX_THREAD_ID || env.CODEX_SANDBOX
      ? { name: "Codex", id: env.CODEX_THREAD_ID }
      : undefined;
  const name = o.from?.trim() || app?.name;
  if (!name) throw new Error("say who writes: --from <name>. To write as the owner, use apx chat.");
  const session = o.session?.trim() || app?.id?.slice(0, 8);
  const place = path.basename(cwd);
  return { name, ...(session ? { session } : {}), ...(place ? { place } : {}) };
}

/** The chat it goes to: the one given, that agent's own latest one, or Home. */
async function recipient(client: ApxClient, o: MessageOptions): Promise<string> {
  if (o.thread) return o.thread;
  if (!o.agent) return "home";
  const { agents } = await client.call("agents.list", {});
  const wanted = o.agent.toLowerCase();
  const agent = agents.find((a) => a.id === o.agent) ?? agents.find((a) => a.name.toLowerCase() === wanted);
  if (!agent) throw new Error(`unknown agent ${o.agent} (see apx agents)`);
  if (agent.kind === "secretary") return "home";
  return (await client.call("threads.create", { kind: "loose", agent_id: agent.id })).id;
}

export async function message(client: ApxClient, text: string, o: MessageOptions): Promise<void> {
  if (process.env.APX_AGENT !== undefined)
    throw new Error("you are a session inside APX: use your continue_session tool, which signs as you.");
  if (!text)
    throw new Error('usage: apx message "<text>" [--thread <id> | --agent <id>] [--session "<name>"] [--detach]');
  const from = senderOf(process.env, process.cwd(), o);
  const wait = Number(o.timeout ?? WAIT_S);
  if (!Number.isFinite(wait) || wait <= 0) throw new Error("--timeout takes a number of seconds");
  const thread = await recipient(client, o);
  const sent = await client.call("threads.send", { thread, text, from });
  if (o.detach) {
    console.log(`sent as ${from.name} · run ${sent.run.id} · thread ${thread}`);
    return;
  }
  console.log(await answerOf(client, thread, sent.run.id, Date.now() + wait * 1000));
  console.log(`— thread ${thread}`);
}
