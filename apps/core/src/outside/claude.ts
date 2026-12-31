// The owner's Claude Code sessions, a terminal's and Claude Desktop's alike: both keep them in the same folder. One
// that is open takes messages from other sessions, so APX sends through a short one of its own (DECISIONS.md#d-366).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { harnessEnv } from "../harness/env.ts";
import { nativeSessions, nativeTranscript } from "../import/late.ts";
import type { NativeHomes, NativeSession } from "../import/native-sessions.ts";
import { ours } from "./processes.ts";
import { follow, type TurnEnd } from "./transcript.ts";
import type { OpenSession, OutsideProgram } from "./types.ts";

const DESKTOP = "Claude Desktop";
const TERMINAL = "Claude Code";
const appOf = (entrypoint: unknown) => (entrypoint === "claude-desktop" ? DESKTOP : TERMINAL);

/** How long the messenger may take: it only hands over one message. */
const SEND_MS = 90_000;
/** The smallest model: it only presses the button, APX writes what is sent and to whom. */
const MESSENGER = "haiku";

type Running = { pid: number; sessionId: string; entrypoint?: string; messagingSocketPath?: string };

/** The sessions Claude Code says are running, from the notes it keeps of them (one file per process). */
function running(home: string): Running[] {
  const dir = path.join(home, "sessions");
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n));
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")) as Running;
      process.kill(r.pid, 0);
      return typeof r.sessionId === "string" ? [r] : [];
    } catch {
      // Gone since, or not ours to see.
      return [];
    }
  });
}

/** The transcript of a session, whichever folder it ran in. */
function transcriptOf(home: string, id: string): string | undefined {
  const root = path.join(home, "projects");
  try {
    return fs
      .readdirSync(root)
      .map((d) => path.join(root, d, `${path.basename(id)}.jsonl`))
      .find((f) => fs.existsSync(f));
  } catch {
    return undefined;
  }
}

const ended: TurnEnd = (o) => {
  if (o.isSidechain) return undefined;
  const m = (o.message ?? {}) as { stop_reason?: unknown; content?: unknown };
  const parts = Array.isArray(m.content) ? (m.content as Array<{ type?: string; text?: string }>) : [];
  if (o.type === "user" && parts.some((p) => p.text?.startsWith("[Request interrupted"))) return "stopped";
  if (o.type !== "assistant" || m.stop_reason !== "end_turn") return undefined;
  const text = parts
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("\n")
    .trim();
  // Its thinking is a line of its own, with the same end: the words come next.
  return text ? { answer: text } : undefined;
};

/** Sends one message to a session's own address, exactly as written, through a session that does only that. */
export type Messenger = (o: { to: string; text: string; from: string; signal: AbortSignal }) => Promise<void>;

export function claudeMessenger(binary: () => Promise<string | undefined>): Messenger {
  return async ({ to, text, from, signal }) => {
    const claude = await binary();
    if (!claude) throw new Error("Claude Code is not installed on this computer");
    const sdk = await import("@anthropic-ai/claude-agent-sdk");
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, SEND_MS);
    let result: { success?: boolean; message?: string } | undefined;
    try {
      const q = sdk.query({
        prompt: 'Call SendMessage once, with to "session" and message "message". Then stop.',
        options: {
          abortController: abort,
          pathToClaudeCodeExecutable: claude,
          cwd: os.tmpdir(),
          model: MESSENGER,
          tools: ["SendMessage"],
          maxTurns: 2,
          persistSession: false,
          settingSources: [],
          strictMcpConfig: true,
          settings: { disableClaudeAiConnectors: true, syncClaudeAiSkills: false, syncClaudeAiPlugins: false },
          extraArgs: { name: from },
          env: harnessEnv("claude"),
          hooks: {
            // What is sent and where is APX's, never the model's.
            PreToolUse: [
              {
                hooks: [
                  async () => ({
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse",
                      permissionDecision: "allow",
                      updatedInput: { to, message: text },
                    },
                  }),
                ],
              },
            ],
            // Sent once: the messenger ends there.
            PostToolUse: [
              {
                hooks: [
                  async (input) => {
                    if ("tool_response" in input) result = input.tool_response as typeof result;
                    return { continue: false };
                  },
                ],
              },
            ],
          },
        },
      });
      for await (const _ of q);
    } catch (err) {
      if (!result) throw err;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
    if (!result?.success) throw new Error(result?.message?.split("\n")[0] || "Claude Code did not send the message");
  };
}

export function claudeProgram(homes: NativeHomes, messenger: Messenger): OutsideProgram {
  return {
    names: [DESKTOP, TERMINAL, "Claude"],
    async list(limit) {
      return nativeSessions(homes, "claude", limit).map((s) => ({ ...s, app: appOf(s.entrypoint) }));
    },
    async turns(s, max) {
      const file = (s as Partial<NativeSession>).file ?? transcriptOf(homes.claude, s.id);
      return file ? nativeTranscript({ ...s, engine: "claude", file }, max) : [];
    },
    touched(id) {
      const file = transcriptOf(homes.claude, id);
      return file ? fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs : undefined;
    },
    async open(id) {
      const found = running(homes.claude).filter((r) => r.sessionId === id);
      const at = found.length ? found.find((r) => !ours(r.pid)) : undefined;
      const file = at && transcriptOf(homes.claude, id);
      if (!at || !file) return undefined;
      const app = appOf(at.entrypoint);
      let heard: OpenSession["heard"] = () => ({ state: "waiting", moved: 0 });
      return {
        app,
        async send(text, from, signal) {
          const to = at.messagingSocketPath;
          if (!to)
            throw new Error(
              `${app} has this session open and takes no messages from outside: close it there, or write there`,
            );
          heard = follow(file, text, ended);
          await messenger({ to: `uds:${to}`, text, from, signal });
        },
        heard: () => heard(),
      };
    },
  };
}
