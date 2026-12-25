// Where a skill came from, as a page its owner can open and pass on: noted when APX imports it (`.sources.json` beside
// the skills), read from the list the `skills` installer keeps in ~/.agents, or from the skill's own frontmatter.
import fs from "node:fs";
import path from "node:path";
import type { SkillOrigin } from "@apx/protocol";
import { parseFrontmatter, textField } from "../apc/frontmatter.ts";
import { realpath, writeAtomic } from "../paths.ts";
import type { Skill } from "./skills.ts";

const NOTES = ".sources.json";
const MAX_BYTES = 1024 * 1024;

/** The page of a folder in a git repository, without what its address may carry (a user, a token, a query). */
export function repoPage(remote: string, ref?: string, dir?: string): string | undefined {
  const hub =
    /^(?:https:\/\/(?:[^\s/@]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
      remote.trim(),
    );
  if (hub) {
    const inside = (dir ?? "").split("/").filter((s) => s && s !== ".");
    const at = inside.length || ref ? `/tree/${[ref ?? "HEAD", ...inside.map(encodeURIComponent)].join("/")}` : "";
    return `https://github.com/${hub[1]}/${hub[2]}${at}`;
  }
  return cleanPage(remote.trim())?.replace(/\.git\/?$/, "");
}

/** An https page, or nothing: a note or a skill's text may say anything. */
function cleanPage(url: string): string | undefined {
  if (!/^https:\/\//i.test(url) || !URL.canParse(url)) return undefined;
  const u = new URL(url);
  u.username = "";
  u.password = "";
  u.search = "";
  u.hash = "";
  return u.href.replace(/\/$/, "");
}

/** What the panel shows: the page, named after what it points at (never after what a note claims). */
function originAt(url: string | undefined): SkillOrigin | undefined {
  const page = url && cleanPage(url);
  if (!page) return undefined;
  const u = new URL(page);
  const parts = u.pathname.split("/").filter(Boolean);
  const label = u.hostname === "github.com" && parts.length > 1 ? parts.slice(0, 2).join("/") : u.host + u.pathname;
  return { url: page, label: label.replace(/\/$/, "") };
}

function readJson(file: string): Record<string, unknown> {
  try {
    if (fs.statSync(file).size > MAX_BYTES) return {};
    const v: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Notes where the skills just copied into `dir` came from; one with no known page loses the note of what it replaced. */
export function noteOrigins(dir: string, pages: Array<{ folder: string; url: string | undefined }>): void {
  const file = path.join(dir, NOTES);
  const notes = readJson(file);
  let changed = false;
  for (const { folder, url } of pages) {
    if (notes[folder] === url) continue;
    changed = true;
    if (url) notes[folder] = url;
    else delete notes[folder];
  }
  if (changed) writeAtomic(file, `${JSON.stringify(notes, null, 2)}\n`);
}

const real = (dir: string) => {
  try {
    return realpath(dir);
  } catch {
    return dir;
  }
};

/** What the `skills` installer wrote about a folder of ~/.agents/skills. */
function installed(home: string, dirs: string[]): string | undefined {
  const root = real(path.join(home, ".agents", "skills"));
  const dir = dirs.map(real).find((d) => path.dirname(d) === root);
  if (!dir) return undefined;
  const all = readJson(path.join(home, ".agents", ".skill-lock.json")).skills as Record<string, unknown> | undefined;
  const entry = (all && Object.hasOwn(all, path.basename(dir)) ? all[path.basename(dir)] : undefined) as
    | { sourceUrl?: unknown; skillPath?: unknown }
    | undefined;
  if (typeof entry?.sourceUrl !== "string") return undefined;
  const at = typeof entry.skillPath === "string" ? path.posix.dirname(entry.skillPath) : undefined;
  return repoPage(entry.sourceUrl, undefined, at);
}

function fromText(dir: string): string | undefined {
  try {
    const { fields } = parseFrontmatter(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"));
    return textField(fields.repository) ?? textField(fields.homepage);
  } catch {
    return undefined;
  }
}

/** The page a skill came from, if anything says so. `home`: the owner's, where the other apps keep theirs. */
export function skillOrigin(skill: Skill, home: string | undefined): SkillOrigin | undefined {
  const notes = readJson(path.join(path.dirname(skill.dir), NOTES));
  const folder = path.basename(skill.dir);
  const noted = Object.hasOwn(notes, folder) ? notes[folder] : undefined;
  // A copy with the same text came from the same place.
  const dirs = [skill.dir, ...skill.copies.filter((c) => c.same).map((c) => c.dir)];
  return (
    originAt(typeof noted === "string" ? noted : undefined) ??
    originAt(home ? installed(home, dirs) : undefined) ??
    originAt(fromText(skill.dir))
  );
}
