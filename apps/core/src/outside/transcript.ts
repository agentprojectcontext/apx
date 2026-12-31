// Following a message through the file a program writes its session to: whether it was taken, and its answer.
import fs from "node:fs";
import type { Heard } from "./types.ts";

type Line = Record<string, unknown>;

/** What one line of the file says about the turn: its answer, that it was cut, or nothing. */
export type TurnEnd = (line: Line) => { answer: string } | "stopped" | undefined;

const SNIPPET = 80;

/** Enough of a message to know it again: a stretch without line breaks or quotes, as it stands inside JSON. */
export function snippetOf(text: string): string {
  const stretches = text.split(/["\\\n\r\t]/).map((s) => s.trim());
  const longest = stretches.reduce((a, b) => (b.length > a.length ? b : a), "");
  return longest.slice(0, SNIPPET);
}

/** Reads `file` from where it ends now: call it before the message goes. */
export function follow(file: string, text: string, turnEnd: TurnEnd): () => Heard {
  const size = () => {
    try {
      return fs.statSync(file).size;
    } catch {
      return 0;
    }
  };
  let at = size();
  let taken = false;
  // Said by the session's own words in progress before ours are in its turn: not an answer to them.
  let inTurn = false;
  let done: Heard | undefined;
  const snippet = snippetOf(text);
  const read = (): string[] => {
    const end = size();
    if (end <= at) return [];
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(end - at);
      fs.readSync(fd, buf, 0, buf.length, at);
      // Only whole lines are read; bytes, not text, so a character cut in half waits for its other half.
      const cut = buf.lastIndexOf(10);
      if (cut < 0) return [];
      at += cut + 1;
      return buf.subarray(0, cut).toString("utf8").split("\n");
    } finally {
      fs.closeSync(fd);
    }
  };
  return () => {
    if (done) return done;
    for (const raw of read()) {
      if (!raw.trim()) continue;
      const mine = raw.includes(snippet);
      if (mine) taken = true;
      let line: Line;
      try {
        line = JSON.parse(raw) as Line;
      } catch {
        continue;
      }
      // Queued is taken, not yet read: the turn it lands in is the one that answers.
      if (mine && line.type !== "queue-operation") {
        inTurn = true;
        continue;
      }
      if (!inTurn) continue;
      const end = turnEnd(line);
      if (!end) continue;
      done = end === "stopped" ? { state: "stopped" } : { state: "answered", text: end.answer };
      return done;
    }
    return { state: taken ? "taken" : "waiting", moved: at };
  };
}
