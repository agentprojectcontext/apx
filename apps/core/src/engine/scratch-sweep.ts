// Empties the chats' temp folders (tools/folders.ts scratchDir) of what nobody uses any more: a deleted chat's whole
// folder, an archived chat's once nothing in it changed for a few days, and anything in a chat's folder as old. Never while a turn or a
// command of that chat runs. See DECISIONS.md#d-297
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Store } from "../domain/store.ts";
import type { Log } from "../log.ts";
import { isInside, samePath } from "../paths.ts";
import { scratchName, scratchNameOf } from "../tools/folders.ts";
import type { BackgroundCheck } from "./background.ts";

const DAY = 86_400_000;

export const SCRATCH = {
  /** What nothing changed in for this long goes: the same as the system's own temp folder on macOS. */
  keepMs: 3 * DAY,
  everyMs: 60 * 60_000,
  /** Entries one walk reads before it gives up and keeps what it was looking at. */
  maxEntries: 500_000,
};

/** Folders of the root that are not a chat's: the MCP servers' working folder. */
const KEEP = new Set(["mcp"]);
/** A removal renames its folder to this prefix first, so a turn starting meanwhile never writes into it. */
const GOING = ".removing-";

type Directory = Pick<fs.Stats, "dev" | "ino">;

function directoryAt(p: string): Directory | undefined {
  try {
    const st = fs.lstatSync(p, { throwIfNoEntry: false });
    return st?.isDirectory() ? st : undefined;
  } catch {
    return undefined;
  }
}

function isSameDirectory(p: string, expected: Directory): boolean {
  const current = directoryAt(p);
  return current?.dev === expected.dev && current.ino === expected.ino;
}

export type ScratchRemoval = {
  path: string;
  /** `archived`: its chat was archived and nothing in it changed within the window; `idle`: the same, any other. */
  why: "archived" | "idle";
  /** What it takes on disk, when the walk that judged it read it all. */
  bytes?: number;
  /** For entries inside a chat's folder, the directory from which the sweep read them. */
  parent?: Directory;
};

export type ScratchState = {
  /** The chat a folder of the root is named after, if it still exists. */
  owner(name: string): { archived: boolean } | undefined;
  /** The folders a turn or a command is using now. */
  busy(): Set<string>;
};

export type SweepOptions = Partial<typeof SCRATCH> & {
  /** When a file last changed (tests read the modification time alone, which they can set). */
  changed?: (st: fs.Stats) => number;
};

/**
 * When something last changed: its modification time or, later, its status change, which a copy keeping old times
 * (`cp -a`, `rsync -a`) cannot set back.
 */
const lastChange = (st: fs.Stats) => Math.max(st.mtimeMs, st.ctimeMs);

type Walk = { since: number; maxEntries: number; changed: (st: fs.Stats) => number };

/** Whether anything at or under `p` changed since `since` (links are never followed), and its size when not. */
async function changedSince(p: string, w: Walk): Promise<{ changed: boolean; bytes: number }> {
  let bytes = 0;
  let entries = 0;
  const stack = [p];
  while (stack.length) {
    const at = stack.pop() as string;
    let st: fs.Stats;
    try {
      st = await fs.promises.lstat(at);
    } catch {
      continue;
    }
    if (w.changed(st) >= w.since || ++entries > w.maxEntries) return { changed: true, bytes };
    bytes += st.blocks !== undefined && st.blocks > 0 ? st.blocks * 512 : st.size;
    if (!st.isDirectory()) continue;
    try {
      for (const name of await fs.promises.readdir(at)) stack.push(path.join(at, name));
    } catch {
      return { changed: true, bytes };
    }
  }
  return { changed: false, bytes };
}

async function entries(dir: string): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * What a sweep at `at` would remove from `root`: in a chat's folder each entry nothing changed in since `keepMs`;
 * an archived chat's folder, and anything else in the root (a deleted chat's, one no chat is named after), whole by
 * the same age. A folder in use is left alone.
 */
export async function planSweep(
  root: string,
  state: ScratchState,
  at: number,
  o: SweepOptions = {},
): Promise<ScratchRemoval[]> {
  const walk = {
    since: at - (o.keepMs ?? SCRATCH.keepMs),
    maxEntries: o.maxEntries ?? SCRATCH.maxEntries,
    changed: o.changed ?? lastChange,
  };
  if (!directoryAt(root)) return [];
  const busy = state.busy();
  const out: ScratchRemoval[] = [];
  const idle = async (p: string, parent?: Directory, why: ScratchRemoval["why"] = "idle") => {
    const r = await changedSince(p, walk);
    if (!r.changed) out.push({ path: p, why, bytes: r.bytes, ...(parent ? { parent } : {}) });
  };
  for (const d of await entries(root)) {
    if (KEEP.has(d.name) || d.name.startsWith(GOING) || busy.has(d.name)) continue;
    const dir = path.join(root, d.name);
    const owner = d.isDirectory() ? state.owner(d.name) : undefined;
    if (owner?.archived) await idle(dir, undefined, "archived");
    else if (owner) {
      const parent = directoryAt(dir);
      if (parent) for (const e of await entries(dir)) await idle(path.join(dir, e.name), parent);
    } else await idle(dir);
  }
  return out;
}

/** The store's view of the chats behind the folders. */
export function storeScratchState(store: Store): ScratchState {
  return {
    owner: (name) => {
      const t = store.threads.get(name);
      return t && { archived: t.archived === true };
    },
    busy: () =>
      new Set(
        store.threads.active().map((id) => scratchName(store, { id, parent_id: store.threads.get(id)?.parent_id })),
      ),
  };
}

export function createScratchSweep(o: { root: string; state: ScratchState; log?: Log | undefined } & SweepOptions) {
  const { root, state } = o;
  /** Removals still on disk, so a sweep never takes one another removal is working on. */
  const going = new Set<string>();

  async function removeAway(away: string): Promise<void> {
    going.add(away);
    try {
      await fs.promises.rm(away, { recursive: true, force: true, maxRetries: 3 });
    } finally {
      going.delete(away);
    }
  }

  /** Renames it away (checked again first: a turn may have started while the walk ran), then deletes it. */
  async function remove(p: string, rootId: Directory, parent?: Directory): Promise<boolean> {
    const name = path.relative(root, p).split(path.sep)[0] ?? "";
    if (!isInside(root, p) || samePath(root, p) || KEEP.has(name) || state.busy().has(name)) return false;
    const top = path.join(root, name);
    const away = path.join(root, `${GOING}${randomUUID()}`);
    // Do not follow a root or chat folder replaced with a link while the walk yielded.
    if (!isSameDirectory(root, rootId) || (parent && !isSameDirectory(top, parent))) return false;
    try {
      fs.renameSync(p, away);
    } catch {
      return false;
    }
    await removeAway(away);
    // A chat's folder the sweep emptied goes too: it is made again on first use.
    if (parent && !state.busy().has(name) && isSameDirectory(root, rootId) && isSameDirectory(top, parent))
      try {
        fs.rmdirSync(top);
      } catch {}
    return true;
  }

  async function sweep(at: Date): Promise<{ removed: number; freed_bytes: number }> {
    const rootId = directoryAt(root);
    if (!rootId) return { removed: 0, freed_bytes: 0 };
    // What a removal cut short (the core stopped half-way) left behind.
    for (const d of await entries(root)) {
      const away = path.join(root, d.name);
      if (d.name.startsWith(GOING) && !going.has(away) && isSameDirectory(root, rootId)) await removeAway(away);
    }
    const plan = await planSweep(root, state, at.getTime(), o);
    let removed = 0;
    let freed = 0;
    for (const r of plan)
      if (await remove(r.path, rootId, r.parent)) {
        removed++;
        freed += r.bytes ?? 0;
      }
    if (removed) o.log?.info({ removed, freed_mb: Math.round(freed / 1048576) }, "chat temp folders emptied");
    return { removed, freed_bytes: freed };
  }

  return {
    sweep,
    /** Deleted chats' folders go at once (a sub-chat has none of its own: it shares its top chat's). */
    async deleted(ids: readonly string[]): Promise<void> {
      // After the deleting transaction: a chat still there (rolled back) keeps its folder.
      await Promise.resolve();
      const rootId = directoryAt(root);
      if (!rootId) return;
      for (const name of ids.map(scratchNameOf)) {
        const dir = path.join(root, name);
        if (!state.owner(name) && fs.existsSync(dir))
          // What is left after a failure goes on the next sweep.
          await remove(dir, rootId).catch((err) =>
            o.log?.warn({ err: String(err).slice(0, 200) }, "a deleted chat's temp folder was not removed"),
          );
      }
    },
    check: {
      id: "scratch-sweep",
      everyMs: SCRATCH.everyMs,
      run: async (at: Date) => {
        await sweep(at);
      },
    } satisfies BackgroundCheck,
  };
}
