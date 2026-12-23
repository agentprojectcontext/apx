// The thread a copy of the store is written in (copy.ts): a big one takes minutes, and the core keeps answering.
import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";

const { from, to } = workerData as { from: string; to: string };
const db = new DatabaseSync(from, { readOnly: true });
db.exec("PRAGMA busy_timeout = 5000");
db.prepare("VACUUM INTO ?").run(to);
db.close();
const made = new DatabaseSync(to, { readOnly: true });
const found = Object.values(made.prepare("PRAGMA quick_check(1)").get() ?? {})[0];
made.close();
parentPort?.postMessage(found === "ok" ? "ok" : `the copy is damaged: ${String(found)}`);
