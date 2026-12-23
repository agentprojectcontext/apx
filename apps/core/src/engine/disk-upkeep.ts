// Keeps the home's own leftovers from growing without end: the output of finished commands (by age and by total size),
// the copies made before a compaction (only the newest are kept) and the pictures of videos that were deleted. The owner's files, chats and other backups are
// never read for removal. See DECISIONS.md#d-171
import fs from "node:fs";
import path from "node:path";
import type { Log } from "../log.ts";
import { pruneVideoCaches } from "../services/video-cache.ts";
import type { BackgroundCheck } from "./background.ts";

const DAY = 86_400_000;
const MB = 1048576;

export const DISK_UPKEEP = {
  everyMs: 60 * 60_000,
  /** A command's output older than this goes. */
  jobLogDays: 14,
  /** All outputs together stay under this; the oldest go first. */
  jobLogBytes: 200 * MB,
  /** An output touched this recently may belong to a command still running: the size cap leaves it. */
  jobLogBusyMs: 6 * 3600_000,
  /** Copies made before a compaction that stay. */
  compactBackups: 2,
};

const JOB_LOG = /^job_[0-9a-z]+\.log$/i;
const COMPACT_COPY = /^apx-before-compact-\d{8}-\d{6}\.db$/;
const SLICE = 400;
const breathe = () => new Promise<void>((r) => setImmediate(r));

type Entry = { abs: string; bytes: number; at: number };

async function remove(files: Entry[]): Promise<number> {
  let freed = 0;
  for (let i = 0; i < files.length; i += SLICE) {
    for (const f of files.slice(i, i + SLICE)) {
      try {
        await fs.promises.unlink(f.abs);
        freed += f.bytes;
      } catch {
        // Gone already or held: the next pass looks again.
      }
    }
    await breathe();
  }
  return freed;
}

/** Job outputs older than the age limit go; then the oldest go until what is left fits the size limit. */
export async function pruneJobLogs(
  home: string,
  now: number,
  limits: Pick<typeof DISK_UPKEEP, "jobLogDays" | "jobLogBytes" | "jobLogBusyMs"> = DISK_UPKEEP,
): Promise<{ files: number; freed_bytes: number }> {
  const dir = path.join(home, "jobs");
  let names: string[];
  try {
    names = (await fs.promises.readdir(dir)).filter((n) => JOB_LOG.test(n));
  } catch {
    return { files: 0, freed_bytes: 0 };
  }
  const all: Entry[] = [];
  for (let i = 0; i < names.length; i += SLICE) {
    const stats = await Promise.all(
      names.slice(i, i + SLICE).map(async (n) => {
        const abs = path.join(dir, n);
        const st = await fs.promises.lstat(abs).catch(() => undefined);
        return st?.isFile() ? { abs, bytes: st.size, at: st.mtimeMs } : undefined;
      }),
    );
    for (const s of stats) if (s) all.push(s);
    await breathe();
  }
  const cutoff = now - limits.jobLogDays * DAY;
  const doomed = all.filter((f) => f.at < cutoff);
  const kept = all.filter((f) => f.at >= cutoff).sort((a, b) => a.at - b.at);
  let total = kept.reduce((n, f) => n + f.bytes, 0);
  for (const f of kept) {
    if (total <= limits.jobLogBytes) break;
    if (now - f.at < limits.jobLogBusyMs) continue;
    doomed.push(f);
    total -= f.bytes;
  }
  const freed = await remove(doomed);
  return { files: doomed.length, freed_bytes: freed };
}

/** Copies made before a compaction (with their -wal/-shm): only the newest `keep` stay. The name holds its date. */
export async function pruneCompactBackups(
  home: string,
  keep: number = DISK_UPKEEP.compactBackups,
): Promise<{ files: number; freed_bytes: number }> {
  const dir = path.join(home, "backups");
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return { files: 0, freed_bytes: 0 };
  }
  const copies = names.filter((n) => COMPACT_COPY.test(n)).sort();
  const old = new Set(copies.slice(0, Math.max(0, copies.length - keep)));
  const doomed: Entry[] = [];
  for (const n of names) {
    const base = n.replace(/-(wal|shm)$/, "");
    if (!old.has(base)) continue;
    const abs = path.join(dir, n);
    const st = await fs.promises.lstat(abs).catch(() => undefined);
    if (st?.isFile()) doomed.push({ abs, bytes: st.size, at: st.mtimeMs });
  }
  const freed = await remove(doomed);
  return { files: doomed.length, freed_bytes: freed };
}

export function createDiskUpkeep(o: {
  home: string;
  log: Log;
  /** Whether a media id still exists: what is kept of one that does not goes. */
  mediaKept: (id: string) => boolean;
  now?: () => number;
  changed?: () => void;
}) {
  const clock = o.now ?? Date.now;
  async function pass() {
    const jobs = await pruneJobLogs(o.home, clock());
    const backups = await pruneCompactBackups(o.home);
    if (jobs.files || backups.files) {
      o.log.info(
        { job_logs: jobs.files, backups: backups.files, freed_bytes: jobs.freed_bytes + backups.freed_bytes },
        "old command output and compaction copies removed",
      );
      o.changed?.();
    }
    await mediaDeleted();
    return { jobs, backups };
  }
  async function mediaDeleted() {
    if ((await pruneVideoCaches(o.home, o.mediaKept)).files) o.changed?.();
  }
  return {
    pass,
    /** A chat's files were just deleted: what was made from them goes now, not on the next pass. */
    mediaDeleted,
    check: {
      id: "disk-upkeep",
      everyMs: DISK_UPKEEP.everyMs,
      run: async () => void (await pass()),
    } satisfies BackgroundCheck,
  };
}
