// The sessions of any agent that speaks the Agent Client Protocol (OpenCode, Qwen Code, Kimi, one the owner added):
// the protocol itself lists and replays them. It says nothing of who else has one open.
import { type AcpAgent, startAgent } from "../harness/acp/agents.ts";
import type { OutsideProgram, OutsideSession, OutsideTurn } from "./types.ts";

const LIST_MS = 20_000;
const LOAD_MS = 60_000;
/** Each look starts the program: a panel that reads the list again soon gets the same one. */
const FRESH_MS = 30_000;
const PAGES = 5;

type Listed = { sessionId?: string; cwd?: string; title?: string | null; updatedAt?: string | null };

export function acpProgram(agent: AcpAgent, home: string, binary: () => Promise<string | undefined>): OutsideProgram {
  let seen: { at: number; sessions: Promise<OutsideSession[]> } | undefined;
  const start = async (cwd: string, onUpdate?: (u: Record<string, unknown>) => void) => {
    const found = await binary();
    return found ? startAgent(agent, { binary: found, cwd, ...(onUpdate ? { onUpdate } : {}) }) : undefined;
  };
  const read = async (): Promise<OutsideSession[]> => {
    const run = await start(home);
    if (!run) return [];
    try {
      if (!run.init.agentCapabilities?.sessionCapabilities?.list) return [];
      const rows: Listed[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < PAGES; page++) {
        const r = await run.rpc.request<{ sessions?: Listed[]; nextCursor?: string }>(
          "session/list",
          cursor ? { cursor } : {},
          LIST_MS,
        );
        rows.push(...(r.sessions ?? []));
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      return rows
        .flatMap((s) =>
          s.sessionId && s.cwd
            ? [
                {
                  id: s.sessionId,
                  title: s.title?.trim() || agent.label,
                  cwd: s.cwd,
                  updated_at: new Date(s.updatedAt ?? 0).toISOString(),
                },
              ]
            : [],
        )
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    } finally {
      await run.close();
    }
  };
  return {
    names: [agent.label],
    async list(limit) {
      if (!seen || Date.now() - seen.at > FRESH_MS) {
        const sessions = read();
        seen = { at: Date.now(), sessions };
        // A look that failed is not kept.
        sessions.catch(() => {
          seen = undefined;
        });
      }
      return (await seen.sessions).slice(0, limit);
    },
    async turns(s, max) {
      const turns: OutsideTurn[] = [];
      const run = await start(s.cwd, (u) => {
        const role =
          u.sessionUpdate === "user_message_chunk"
            ? "user"
            : u.sessionUpdate === "agent_message_chunk"
              ? "assistant"
              : undefined;
        const text = (u.content as { text?: string } | undefined)?.text;
        if (!role || !text) return;
        const last = turns.at(-1);
        if (last?.role === role) last.text += text;
        else turns.push({ role, text });
      });
      if (!run) return [];
      try {
        await run.rpc.request("session/load", { sessionId: s.id, cwd: s.cwd, mcpServers: [] }, LOAD_MS);
        return turns.slice(-max);
      } finally {
        await run.close();
      }
    },
  };
}
