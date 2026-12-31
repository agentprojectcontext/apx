// The owner's Codex sessions, its app's and a terminal's alike. One that is open takes what `codex queue` leaves it.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { harnessEnv } from "../harness/env.ts";
import { nativeSessions, nativeTranscript, sessionPath } from "../import/late.ts";
import type { NativeHomes, NativeSession } from "../import/native-sessions.ts";
import { holders } from "./processes.ts";
import { follow, type TurnEnd } from "./transcript.ts";
import type { OpenSession, OutsideProgram } from "./types.ts";

const run = promisify(execFile);
const SEND_MS = 30_000;

const ended: TurnEnd = (o) => {
  const p = (o.payload ?? {}) as { type?: string; last_agent_message?: unknown };
  if (o.type !== "event_msg") return undefined;
  if (p.type === "turn_aborted") return "stopped";
  return p.type === "task_complete" ? { answer: String(p.last_agent_message ?? "").trim() } : undefined;
};

export function codexProgram(homes: NativeHomes, binary: () => Promise<string | undefined>): OutsideProgram {
  return {
    names: ["Codex"],
    async list(limit) {
      return nativeSessions(homes, "codex", limit);
    },
    async turns(s, max) {
      const file = (s as Partial<NativeSession>).file ?? sessionPath(homes, s.id);
      return file ? nativeTranscript({ ...s, engine: "codex", file }, max) : [];
    },
    touched(id) {
      const file = sessionPath(homes, id);
      return file ? fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs : undefined;
    },
    async open(id) {
      const file = sessionPath(homes, id);
      if (!file || !(await holders(file)).length) return undefined;
      let heard: OpenSession["heard"] = () => ({ state: "waiting", moved: 0 });
      return {
        app: "Codex",
        async send(text, _from, signal) {
          const codex = await binary();
          if (!codex) throw new Error("Codex is not installed on this computer");
          heard = follow(file, text, ended);
          await run(codex, ["queue", "--thread", id, `--message=${text}`], {
            env: harnessEnv("codex"),
            timeout: SEND_MS,
            signal,
          });
        },
        heard: () => heard(),
      };
    },
  };
}
