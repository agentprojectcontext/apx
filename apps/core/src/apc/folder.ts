// The folder a project keeps APX's files in (`.apx/`), and the move from `.apc/`, the name earlier versions used: run
// by itself at start and on register; a project it could not move keeps working from `.apc/`. See DECISIONS.md#d-275
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isInside, real } from "../paths.ts";

/** Agents, project.json, memory, skills, MCP servers, recipes: the project's own APX files, next to AGENTS.md. */
export const APX_DIR = ".apx";
/** Where earlier APX versions (and v1) kept the same files. Goes with the move once no install has one. */
export const LEGACY_DIR = ".apc";
/**
 * A folder that holds APX's own home can never be a project: at the user's home folder, its `.apx/` would be the
 * folder where APX keeps its data, so reading or writing project files there would touch APX itself.
 */
export const holdsApxHome = (root: string, home: string): boolean => isInside(real(root), real(home));

/** What the owner is told when they pick such a folder. */
export const holdsApxHomeMessage = (root: string): string =>
  `${root} holds the folder where APX keeps its own data, so it can't be a project. Pick a folder inside it instead.`;

/** Folders inside either where agents keep git worktrees: a checkout of the code, never moved or guarded. */
export const CHECKOUTS: ReadonlySet<string> = new Set(["worktree", "worktrees"]);

export const isLink = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

const isDir = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** What `.apc/` still holds besides worktrees: what the move takes. Empty with no `.apc/` or a link there. */
function legacyEntries(root: string): string[] {
  const dir = path.join(root, LEGACY_DIR);
  if (!isDir(dir)) return [];
  try {
    return fs
      .readdirSync(dir)
      .filter((e) => !CHECKOUTS.has(e))
      .sort();
  } catch {
    return [];
  }
}

/** The project's files are only in `.apc/` (a move has not run or failed): it works from there until one succeeds. */
export const needsFolderMove = (root: string): boolean =>
  !isDir(path.join(root, APX_DIR)) && !isLink(path.join(root, APX_DIR)) && legacyEntries(root).length > 0;

/** Something in `.apc/` is still there to move or clear. */
export const hasLegacyFolder = (root: string): boolean => legacyEntries(root).length > 0;

export type FolderMove = {
  /** Files of `.apc/` that are now in `.apx/` (ones already there and equal count too). */
  files: number;
  /** `.apc/` is gone, or holds only worktrees (`kept`). */
  done: boolean;
  /** Worktree folders left in `.apc/`: a git checkout moves with `git worktree move`, never by copying. */
  kept: string[];
  /** Files `.apx/` already has with other content: nothing of `.apc/` was removed. */
  conflicts: string[];
};

/** Every file and link under `dir/rel`, as paths relative to `dir`. */
function walk(dir: string, rel: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...walk(dir, r));
    else if (e.isFile() || e.isSymbolicLink()) out.push(r);
  }
  return out;
}

const exists = (p: string): boolean => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;

/** Whether two entries are the same: equal bytes, links to the same place, or folders holding the same. */
export function same(a: string, b: string): boolean {
  try {
    const la = fs.lstatSync(a);
    const lb = fs.lstatSync(b);
    if (la.isSymbolicLink() || lb.isSymbolicLink())
      return la.isSymbolicLink() && lb.isSymbolicLink() && fs.readlinkSync(a) === fs.readlinkSync(b);
    if (la.isDirectory() && lb.isDirectory()) {
      const files = walk(a, "").sort();
      return (
        files.join("\0") === walk(b, "").sort().join("\0") && files.every((f) => same(path.join(a, f), path.join(b, f)))
      );
    }
    return la.isFile() && lb.isFile() && la.size === lb.size && fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

/** A link is copied as the link it is, never followed: a repo must not pull another file of the machine in. */
export function copyEntry(from: string, to: string): void {
  if (isDir(from)) {
    fs.mkdirSync(to, { recursive: true });
    for (const f of walk(from, "")) copyEntry(path.join(from, f), path.join(to, f));
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (isLink(from)) fs.symlinkSync(fs.readlinkSync(from), to);
  else fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
}

/** Takes one entry away; a link goes, never what it leads to. */
export function dropEntry(at: string): void {
  if (isDir(at)) fs.rmSync(at, { recursive: true });
  // rmSync leaves a link that leads nowhere in place.
  else fs.unlinkSync(at);
}

/** Every file the move takes from `.apc/`. */
const legacyFiles = (root: string): string[] =>
  legacyEntries(root).flatMap((e) =>
    isDir(path.join(root, LEGACY_DIR, e)) ? walk(path.join(root, LEGACY_DIR), e) : [e],
  );

/**
 * What both folders have and is not the same, for the owner to pick (folder-versions.ts): files with other content, or
 * a file where the other has a folder or a link. Only real folders on both sides are looked into.
 */
export function splitFiles(root: string): string[] {
  const split = (rel: string): string[] => {
    const old = path.join(root, LEGACY_DIR, rel);
    const now = path.join(root, APX_DIR, rel);
    if (!exists(now)) return [];
    if (isDir(old) && isDir(now)) return fs.readdirSync(old).flatMap((e) => split(path.join(rel, e)));
    return same(old, now) ? [] : [rel];
  };
  return legacyEntries(root).flatMap(split);
}

/** Tells one state of the split files from another: the owner hears of each once. */
function printOf(root: string, files: string[]): string {
  const hash = createHash("sha256");
  const add = (file: string) =>
    hash.update(`${file}\0`).update(isLink(file) ? fs.readlinkSync(file) : isDir(file) ? "" : fs.readFileSync(file));
  for (const f of files)
    for (const dir of [APX_DIR, LEGACY_DIR]) {
      const at = path.join(root, dir, f);
      add(at);
      if (isDir(at)) for (const inside of walk(at, "").sort()) add(path.join(at, inside));
    }
  return hash.digest("hex");
}

/**
 * Moves a project's files from `.apc/` to `.apx/`: copies, checks that every file arrived equal, and only then
 * removes them from `.apc/`. With no `.apx/` yet the copy is made aside and renamed in at once, so a reindex never
 * sees half of it. Safe to run again: equal files count as
 * moved, and a file `.apx/` has with other content stops before anything is removed. Worktrees stay where they are.
 */
export function moveLegacyFolder(root: string): FolderMove {
  const abs = path.resolve(root);
  const from = path.join(abs, LEGACY_DIR);
  const to = path.join(abs, APX_DIR);
  for (const [p, name] of [
    [from, LEGACY_DIR],
    [to, APX_DIR],
  ] as const)
    if (isLink(p)) throw new Error(`${name} is a link: nothing moved`);
  if (fs.existsSync(to) && !isDir(to)) throw new Error(`a file named ${APX_DIR} is in the way: nothing moved`);
  const entries = legacyEntries(abs);
  const checkouts = () => (isDir(from) ? fs.readdirSync(from).filter((e) => CHECKOUTS.has(e)) : []);
  if (!entries.length) {
    clearEmpty(from);
    return { files: 0, done: true, kept: checkouts(), conflicts: [] };
  }
  const files = legacyFiles(abs);
  if (!fs.existsSync(to)) {
    const aside = path.join(abs, `${APX_DIR}.moving-${randomBytes(4).toString("hex")}`);
    try {
      for (const f of files) copyEntry(path.join(from, f), path.join(aside, f));
      const differ = files.filter((f) => !same(path.join(from, f), path.join(aside, f)));
      if (differ.length) throw new Error(`the copy did not match: ${differ.join(", ")}`);
      fs.renameSync(aside, to);
    } catch (err) {
      fs.rmSync(aside, { recursive: true, force: true });
      throw err;
    }
  } else {
    const conflicts = splitFiles(abs);
    if (conflicts.length) return { files: 0, done: false, kept: checkouts(), conflicts };
    for (const f of files) if (!exists(path.join(to, f))) copyEntry(path.join(from, f), path.join(to, f));
  }
  const differ = files.filter((f) => !same(path.join(from, f), path.join(to, f)));
  if (differ.length)
    throw new Error(`nothing removed from ${LEGACY_DIR}: these did not arrive equal: ${differ.join(", ")}`);
  // Only what was checked goes: a file someone wrote there meanwhile stays, for the next move.
  for (const f of files) dropEntry(path.join(from, f));
  for (const e of entries) dropEmpty(path.join(from, e));
  clearEmpty(from);
  return { files: files.length, done: true, kept: checkouts(), conflicts: [] };
}

function dropEmpty(dir: string): void {
  if (!isDir(dir)) return;
  for (const e of fs.readdirSync(dir)) dropEmpty(path.join(dir, e));
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

/** Removes `.apc/` once nothing but empty worktree folders is left; a worktree folder with anything in it stays. */
function clearEmpty(dir: string): void {
  if (!isDir(dir)) return;
  for (const e of fs.readdirSync(dir))
    if (CHECKOUTS.has(e) && isDir(path.join(dir, e)) && !fs.readdirSync(path.join(dir, e)).length)
      fs.rmdirSync(path.join(dir, e));
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

/**
 * The folder name a project's files are in now: `.apx`, or `.apc` while they could not be moved yet (that project keeps
 * working from there, reads and writes, until a move succeeds).
 */
export const ownDir = (root: string): string => (needsFolderMove(root) ? LEGACY_DIR : APX_DIR);

/** The folder a project's files are in now (see ownDir). */
export const projectDir = (root: string): string => path.join(root, ownDir(root));

/** What moving one project's folder did, as the owner is told it; nothing when there was nothing to move. */
export type FolderOutcome =
  | { state: "moved"; files: number; kept: string[] }
  /** `print`: which versions they are, so the same ones are not told again. */
  | { state: "conflict"; conflicts: string[]; print: string }
  | { state: "failed"; error: string };

/** The move for one project, never throwing: what start and register run on every folder that still has `.apc/`. */
export function moveIfLegacy(root: string): FolderOutcome | undefined {
  if (!hasLegacyFolder(root)) return undefined;
  try {
    const r = moveLegacyFolder(root);
    if (r.conflicts.length)
      return { state: "conflict", conflicts: r.conflicts, print: printOf(path.resolve(root), r.conflicts) };
    return { state: "moved", files: r.files, kept: r.kept };
  } catch (err) {
    return { state: "failed", error: err instanceof Error ? err.message : String(err) };
  }
}
