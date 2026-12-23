// A copy of the store made while the core runs, before a change to all the owner's projects (DECISIONS.md#d-322).
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";

/** Room left over once the copy is written. */
const SPARE_BYTES = 200 * 1024 * 1024;

/** Whether the store's copy fits in the disk `home` is on, and what it needs. */
export async function copyRoom(home: string): Promise<{ fits: boolean; needs: number }> {
  const size = ["apx.db", "apx.db-wal"].reduce(
    (sum, f) => sum + (fs.statSync(path.join(home, f), { throwIfNoEntry: false })?.size ?? 0),
    SPARE_BYTES,
  );
  const disk = await fs.promises.statfs(home);
  return { fits: disk.bavail * disk.bsize >= size, needs: size };
}

/** Writes a checked copy of the store to `backups/<name>`, readable only by the owner; whole or not at all. */
export async function copyStore(home: string, name: string, stop?: AbortSignal): Promise<void> {
  stop?.throwIfAborted();
  const dir = path.join(home, "backups");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, name);
  // A core that stopped halfway leaves a part nobody reads.
  const part = `${file}.part`;
  fs.rmSync(part, { force: true });
  // Made empty first, so what is written in it is never open to others.
  fs.writeFileSync(part, "", { mode: 0o600 });
  try {
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL("./copy-worker.ts", import.meta.url), {
        workerData: { from: path.join(home, "apx.db"), to: part },
      });
      worker.unref();
      stop?.addEventListener("abort", () => void worker.terminate(), { once: true });
      let said: unknown;
      worker.on("message", (m) => (said = m));
      worker.on("error", reject);
      worker.on("exit", () =>
        said === "ok" ? resolve() : reject(new Error(String(said ?? "the copy stopped halfway"))),
      );
    });
    fs.renameSync(part, file);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
}
