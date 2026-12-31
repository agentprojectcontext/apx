// Which programs have a session's file open.
import { execFile, execFileSync } from "node:child_process";
import { which } from "../harness/detect.ts";

const LOOK_MS = 5_000;

/** Whether a process is this core's own child: its turn, not another program's. */
export function ours(pid: number): boolean {
  if (process.platform === "win32") return false;
  try {
    const parent = execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8", timeout: LOOK_MS });
    return Number(parent) === process.pid;
  } catch {
    return false;
  }
}

/** The other programs with this file open; none where the system cannot tell. */
export async function holders(file: string): Promise<number[]> {
  const lsof = await which("lsof");
  if (!lsof) return [];
  const out = await new Promise<string>((resolve) =>
    // It ends with an error when nobody has the file.
    execFile(lsof, ["-t", "--", file], { timeout: LOOK_MS }, (_, stdout) => resolve(String(stdout ?? ""))),
  );
  return out
    .split("\n")
    .map(Number)
    .filter((pid) => pid > 0 && pid !== process.pid && !ours(pid));
}
