// The owner's cleanup by age in Settings › Storage: files received or sent in chats and finished commands' output,
// older than 30, 90 or 180 days, counted on request with the same bounded walk as storage.ts. A background check does
// the same for received files past 90 days. A file something still holds stays, and a removed file's message stays and
// says so. See DECISIONS.md#d-291 and DECISIONS.md#d-306
import fs from "node:fs";
import path from "node:path";
import { OLD_AGES, type OldAge, type OldAgeUsage, type OldUploads } from "@apx/protocol";
import type { AgedMedia, MediaAgingRepo } from "./domain/media-aging.ts";
import type { BackgroundCheck } from "./engine/background.ts";
import type { Log } from "./log.ts";
import { insideReal, isInside, samePath } from "./paths.ts";
import { type WalkLimits, walk } from "./storage.ts";

const DAY = 86_400_000;
/** Where chat files live: what people sent, and APX's copies of files an agent sent. */
const FILE_ROOTS = ["media/uploads", "media/sent"];
/** What the background check ages out by itself: only what people sent, never APX's own copies. */
const UPLOADS = ["media/uploads"];
export const UPLOAD_AGEING = { days: 90, everyMs: 24 * 3600_000 };
/** The setting that turns the daily ageing off ("1"); unset means on. */
export const UPLOAD_AGEING_OFF = "storage_upload_ageing_off";
const JOB_LOG = /^(job_[0-9a-z]+)\.log$/i;
const LIMITS: WalkLimits = { maxEntries: 400_000, deadlineMs: 30_000 };
/** Rows or files handled between two turns of the event loop: the core keeps answering through a big sweep. */
const SLICE = 400;
const breathe = () => new Promise<void>((r) => setImmediate(r));

function slices<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += SLICE) out.push(xs.slice(i, i + SLICE));
  return out;
}

export type OldFilesOptions = {
  home: string;
  store: MediaAgingRepo;
  limits?: WalkLimits;
  /** Space was freed: the measure starts again and the panel hears. */
  changed?: () => void;
  /** Where the background check says what it freed. */
  log?: Log;
  /** Whether the daily ageing runs (the owner can turn it off); on when not given. */
  auto?: { on: () => boolean; set: (on: boolean) => void };
};

type Candidate = AgedMedia & { held: boolean };
type JobLog = { abs: string; bytes: number; at: number };

function isHeld(m: AgedMedia, held: Set<string>, quoted: Set<string>): boolean {
  const name = path
    .basename(m.path)
    .replace(/\.[^.]*$/, "")
    .toLowerCase();
  return held.has(m.id) || quoted.has(m.id.toLowerCase()) || quoted.has(name);
}

/** Deletes a file and the date folders it leaves empty, never a root itself. */
function unlink(abs: string, roots: string[]): number | undefined {
  let bytes: number;
  try {
    const st = fs.lstatSync(abs);
    if (!st.isFile()) return undefined;
    bytes = st.blocks !== undefined && st.blocks > 0 ? st.blocks * 512 : st.size;
    fs.unlinkSync(abs);
  } catch (e) {
    // Already gone: its row can go too.
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? 0 : undefined;
  }
  for (let dir = path.dirname(abs); roots.some((r) => isInside(r, dir) && !samePath(r, dir)); ) {
    try {
      fs.rmdirSync(dir);
    } catch {
      break;
    }
    dir = path.dirname(dir);
  }
  return bytes;
}

export function createOldFiles(o: OldFilesOptions) {
  const limits = o.limits ?? LIMITS;
  const clock = limits.now ?? Date.now;
  /** A clean folder that is a link, or resolves outside the home, is never read for removal. */
  const real = (rel: string) => {
    try {
      return !fs.lstatSync(path.join(o.home, ...rel.split("/"))).isSymbolicLink() && insideReal(o.home, rel);
    } catch {
      return false;
    }
  };
  const fileRoots = (rels = FILE_ROOTS) => rels.filter(real).map((r) => path.join(o.home, ...r.split("/")));

  /** Chat files under `rels` from before `before`, each marked when something still holds it. */
  async function files(before: number, rels = FILE_ROOTS): Promise<Candidate[]> {
    const roots = fileRoots(rels);
    if (!roots.length) return [];
    const aged = o.store
      .olderThan(new Date(before).toISOString())
      .filter((m) => roots.some((r) => isInside(r, m.path) && !samePath(r, m.path)));
    if (!aged.length) return [];
    await breathe();
    const held = o.store.held();
    await breathe();
    const quoted = o.store.quoted();
    for (const part of slices(aged)) {
      await breathe();
      for (const id of o.store.documents(part.map((m) => m.id))) held.add(id);
    }
    return aged.map((m) => ({ ...m, held: isHeld(m, held, quoted) }));
  }

  /** When each command ended, null while it runs; read a page at a time. */
  async function jobEnds(): Promise<Map<string, string | null>> {
    const ends = new Map<string, string | null>();
    for (let after = ""; ; ) {
      const page = o.store.jobEnds(after, 1_000);
      for (const r of page) ends.set(r.id, r.at);
      if (page.length < 1_000) return ends;
      after = page[page.length - 1]?.id ?? after;
      await breathe();
    }
  }

  /** Finished commands' output files, with when each command ended (its file's time when its row is gone). */
  async function jobLogs(): Promise<{ logs: JobLog[]; partial: boolean }> {
    if (!real("jobs")) return { logs: [], partial: false };
    const ends = await jobEnds();
    const logs: JobLog[] = [];
    const { partial } = await walk(o.home, ["jobs"], limits, (f) => {
      const parts = f.rel.split("/");
      const id = parts.length === 2 ? JOB_LOG.exec(parts[1] ?? "")?.[1] : undefined;
      if (!id) return;
      const end = ends.get(id);
      if (end === null) return; // still running
      const at = end ? Date.parse(end) : f.mtimeMs;
      logs.push({ abs: f.abs, bytes: f.bytes, at: Number.isNaN(at) ? f.mtimeMs : at });
    });
    return { logs, partial };
  }

  const cutoff = (days: number, now: number) => now - days * DAY;

  /** Removes the files under `rels` from before `before` that nothing holds, checking again right before each slice. */
  async function removeFiles(before: number, now: number, rels: string[]): Promise<{ files: number; bytes: number }> {
    const roots = fileRoots(rels);
    const at = new Date(now).toISOString();
    let bytes = 0;
    let count = 0;
    for (const part of slices((await files(before, rels)).filter((m) => !m.held))) {
      await breathe();
      // Refresh live references after yielding; nothing can interleave through unlink and forget.
      const held = o.store.held();
      const quoted = o.store.quoted();
      for (const id of o.store.documents(part.map((m) => m.id))) held.add(id);
      const gone: string[] = [];
      for (const m of part) {
        if (isHeld(m, held, quoted)) continue;
        // A date folder that is a link out of the home is never followed.
        if (!insideReal(o.home, m.path) || !roots.some((r) => isInside(r, m.path) && !samePath(r, m.path))) continue;
        const freed = unlink(m.path, roots);
        if (freed === undefined) continue;
        gone.push(m.id);
        bytes += freed;
        count++;
      }
      o.store.forget(gone, at);
    }
    return { files: count, bytes };
  }

  const autoOn = () => o.auto?.on() ?? true;

  /** Received files past 90 days, split into what would go and what something holds: the cleaner and the check agree. */
  async function uploads(): Promise<OldUploads> {
    const all = await files(cutoff(UPLOAD_AGEING.days, clock()), UPLOADS);
    const free = all.filter((m) => !m.held);
    const kept = all.filter((m) => m.held);
    return {
      days: UPLOAD_AGEING.days,
      files: free.length,
      files_bytes: free.reduce((n, m) => n + m.bytes, 0),
      kept: kept.length,
      kept_bytes: kept.reduce((n, m) => n + m.bytes, 0),
      auto: autoOn(),
    };
  }

  /** Received files past 90 days that nothing holds go: the owner's one-click choice and the daily check. */
  async function clearUploads(): Promise<{ files: number; freed_bytes: number }> {
    const days = UPLOAD_AGEING.days;
    const now = clock();
    const r = await removeFiles(cutoff(days, now), now, UPLOADS);
    if (r.files) {
      o.log?.info({ files: r.files, freed_bytes: r.bytes, days }, "received files nothing uses aged out");
      o.changed?.();
    }
    return { files: r.files, freed_bytes: r.bytes };
  }

  return {
    /** What each age would free now. */
    async preview(): Promise<{ ages: OldAgeUsage[]; uploads: OldUploads; partial?: boolean }> {
      const now = clock();
      const oldest = Math.max(...OLD_AGES.map((d) => cutoff(d, now)));
      const media = await files(oldest);
      const { logs, partial } = await jobLogs();
      const ages = OLD_AGES.map((days) => {
        const before = cutoff(days, now);
        const old = media.filter((m) => Date.parse(m.created_at) < before);
        const free = old.filter((m) => !m.held);
        const kept = old.filter((m) => m.held);
        const jobs = logs.filter((l) => l.at < before);
        return {
          days,
          files: free.length,
          files_bytes: free.reduce((n, m) => n + m.bytes, 0),
          kept: kept.length,
          kept_bytes: kept.reduce((n, m) => n + m.bytes, 0),
          jobs: jobs.length,
          jobs_bytes: jobs.reduce((n, l) => n + l.bytes, 0),
        };
      });
      return { ages, uploads: await uploads(), ...(partial ? { partial } : {}) };
    },
    /** Removes what the chosen age covers; what something holds stays. */
    async clear(p: { days: OldAge; files: boolean; jobs: boolean }) {
      const now = clock();
      const before = cutoff(p.days, now);
      let freed = 0;
      let fileCount = 0;
      let jobCount = 0;
      if (p.files) {
        const r = await removeFiles(before, now, FILE_ROOTS);
        freed += r.bytes;
        fileCount = r.files;
      }
      if (p.jobs) {
        const root = [path.join(o.home, "jobs")];
        const old = (await jobLogs()).logs.filter((l) => l.at < before);
        for (const [i, l] of old.entries()) {
          if (i % SLICE === 0) await breathe();
          const bytes = unlink(l.abs, root);
          if (bytes === undefined) continue;
          freed += bytes;
          jobCount++;
        }
      }
      if (fileCount || jobCount) o.changed?.();
      return { freed_bytes: freed, files: fileCount, jobs: jobCount };
    },
    uploads,
    clearUploads,
    setAuto(on: boolean): { on: boolean } {
      o.auto?.set(on);
      return { on: autoOn() };
    },
    /** Once a day, unless the owner turned it off: the same removal as `clearUploads`. */
    check: {
      id: "upload-ageing",
      everyMs: UPLOAD_AGEING.everyMs,
      run: async () => {
        if (autoOn()) await clearUploads();
      },
    } satisfies BackgroundCheck,
  };
}

export type OldFiles = ReturnType<typeof createOldFiles>;
