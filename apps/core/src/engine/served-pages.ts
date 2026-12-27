// Which background commands serve a page, so a restart of APX starts them again (DECISIONS.md#d-351).
import fs from "node:fs";

/** When a command that just started is asked whether it takes connections: a server may build first. */
export const LOOKS_MS = [2_000, 10_000, 60_000];

/** What opens the computer to the internet at a new address each time: only an agent, asked, starts it. */
const TUNNEL = /\b(cloudflared|ngrok|localtunnel|lt|bore|funnel|serveo|ssh)\b/i;
/** Several commands in one: starting it again would repeat the others too. */
const SEVERAL = /[;&|\n`<>]|\$\(/;

/** One plain command that only serves: started again it does the same, and nothing else. */
export const startsAgain = (command: string): boolean => {
  const plain = command.trim().replace(/^cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)\s*&&\s*/, "");
  return !SEVERAL.test(plain) && !TUNNEL.test(plain);
};

/** Beside a job's output, until when it may run: written once it is seen serving, gone when it ends for good. */
export const servedNote = (output: string) => {
  const file = output.replace(/\.log$/, ".serves");
  return {
    write: (until: number) => fs.writeFileSync(file, String(until)),
    read: (): number | undefined => {
      try {
        return Number(fs.readFileSync(file, "utf8")) || undefined;
      } catch {
        return undefined;
      }
    },
    drop: () => fs.rmSync(file, { force: true }),
  };
};
