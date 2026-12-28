// On macOS an extension that focuses its window does not bring Chrome in front of the app the owner is in: opening the
// very application that started this host does.
import { execFile } from "node:child_process";

type Run = (file: string, args: string[]) => Promise<string>;
const command: Run = (file, args) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { timeout: 5_000 }, (error, out) => (error ? reject(error) : resolve(out))),
  );

/** Brings the browser running as `pid` in front of every other app; elsewhere focusing its window is enough. */
export async function browserToFront(
  pid = process.ppid,
  platform: NodeJS.Platform = process.platform,
  run: Run = command,
): Promise<void> {
  if (platform !== "darwin") return;
  const app = /^(\/.+?\.app)\/Contents\//.exec((await run("/bin/ps", ["-o", "comm=", "-p", String(pid)])).trim())?.[1];
  if (app) await run("/usr/bin/open", ["-a", app]);
}
