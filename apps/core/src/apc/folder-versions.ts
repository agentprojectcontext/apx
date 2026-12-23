// A project whose `.apc/` (the folder earlier versions used) and `.apx/` hold different versions of the same files: what
// each side has, and the move once the owner said which stays. The other version is kept as a copy, never lost.
// See DECISIONS.md#d-275
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  APX_DIR,
  copyEntry,
  dropEntry,
  type FolderMove,
  isLink,
  LEGACY_DIR,
  moveLegacyFolder,
  same,
  splitFiles,
} from "./folder.ts";

type Side = { at: string; size: number };
/** One file both folders have with other content: `apx` is the one in use, `apc` the one from before. */
export type FileVersions = { path: string; apx: Side; apc: Side };
export type KeptVersion = { path: string; keep: "apx" | "apc" };

const sideOf = (file: string): Side => {
  const st = fs.lstatSync(file);
  return { at: st.mtime.toISOString(), size: st.size };
};

export function folderVersions(root: string): FileVersions[] {
  return splitFiles(root).map((f) => ({
    path: f,
    apx: sideOf(path.join(root, APX_DIR, f)),
    apc: sideOf(path.join(root, LEGACY_DIR, f)),
  }));
}

/**
 * Settles every split file as the owner picked and moves the rest. Each version not kept is copied to `backup` and
 * checked there first. The picked ones are made aside and renamed into `.apx/`, the folder in use, so an agent never goes
 * missing from it, and a stop halfway loses nothing: a retry goes on from there.
 */
export function keepVersions(root: string, picks: KeptVersion[], backup: string): FolderMove {
  const abs = path.resolve(root);
  if (isLink(path.join(abs, APX_DIR)) || isLink(path.join(abs, LEGACY_DIR)))
    throw new Error("one of the folders is a link: nothing changed");
  const files = splitFiles(abs);
  const chosen = new Map(picks.map((p) => [p.path, p.keep]));
  const missing = files.filter((f) => !chosen.has(f));
  if (missing.length) throw new Error(`these changed meanwhile, pick again: ${missing.join(", ")}`);
  const copied = (from: string, to: string) => {
    copyEntry(from, to);
    if (!same(from, to)) throw new Error(`could not keep a copy of ${path.basename(from)}: nothing changed`);
  };
  const aside = path.join(abs, `${APX_DIR}.moving-${randomBytes(4).toString("hex")}`);
  const taken = files.filter((f) => chosen.get(f) === "apc");
  try {
    for (const f of files) {
      const dir = chosen.get(f) === "apx" ? LEGACY_DIR : APX_DIR;
      copied(path.join(abs, dir, f), path.join(backup, dir, f));
    }
    for (const f of taken) copied(path.join(abs, LEGACY_DIR, f), path.join(aside, "new", f));
    for (const f of taken) swapIn(path.join(aside, "new", f), path.join(abs, APX_DIR, f), path.join(aside, "old", f));
  } finally {
    fs.rmSync(aside, { recursive: true, force: true });
  }
  for (const f of files) if (chosen.get(f) === "apx") dropEntry(path.join(abs, LEGACY_DIR, f));
  return moveLegacyFolder(abs);
}

/** Puts `next` in the place of `at`, or leaves `at` as it was. Over a file it is one step; a folder has to step aside. */
function swapIn(next: string, at: string, old: string): void {
  if (!fs.lstatSync(at).isDirectory() && !fs.lstatSync(next).isDirectory()) {
    fs.renameSync(next, at);
    return;
  }
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.renameSync(at, old);
  try {
    fs.renameSync(next, at);
  } catch (err) {
    fs.renameSync(old, at);
    throw err;
  }
}
