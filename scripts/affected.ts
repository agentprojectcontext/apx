#!/usr/bin/env node
// What a change can break, and only that: the files changed since the branch left staging (commits, edits and new
// files), the import graph read backwards from them, and the checks that reach them.
//   node scripts/affected.ts list        # what changed and what `pnpm check` would run
//   node scripts/affected.ts typecheck   # the TypeScript projects that reach a change
//   node scripts/affected.ts test        # the unit test files that reach a change
//   node scripts/affected.ts e2e         # the panel specs that reach a change (--all: every spec)
//   node scripts/affected.ts perf        # the lightness budgets, when the panel or the design system changed
// The base is `--base <ref>`, else APX_CHECK_BASE, else origin/staging (or staging). A change to what every check
// stands on (lockfile, a package.json, tsconfig, these scripts) runs that layer whole. CI still runs everything on
// every push and pull request, and a release cut runs `pnpm preflight` and `pnpm verify` whole (rules/TESTING.md).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { parseTestScript, runFiles, type Suite, suites } from "./test-shard.ts";

const CODE = /\.(?:ts|tsx|mts|mjs|js|cjs)$/;
const EXTENSIONS = [".ts", ".tsx", ".mts", ".mjs", ".js", "/index.ts", "/index.tsx", "/index.js"];

/** Files that every check stands on: a change to one runs the layer whole. */
const GLOBAL = [
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /(^|\/)package\.json$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /^biome\.jsonc?$/,
  /^knip\.(json|ts)$/,
  /^packages\/config\//,
  /^\.github\/actions\//,
  /^scripts\/(affected|test-shard|verify|failed-files-reporter)\.ts$/,
];

/**
 * Where nearly every test of a package passes (the harness that starts a whole core, the store every repo hangs off).
 * By default a change reaches the tests that load it without going through one of these; `--wide` goes through them.
 */
const HUBS = new Set([
  "apps/core/src/server.ts",
  "apps/core/src/engine/testkit.ts",
  "apps/core/src/engine/engine.ts",
  "apps/core/src/domain/store.ts",
  "apps/core/src/rpc/router.ts",
]);

/** Parts of the repo no unit test reads. */
const NO_TESTS = [/^rules\//, /^apps\/docs\//, /^plan\//, /^\.github\//, /^[^/]+\.md$/, /^\.claude\//];

const posix = (p: string) => p.split(path.sep).join("/");
const under = (dir: string, file: string) => dir === "." || file === dir || file.startsWith(`${dir}/`);

function git(root: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${(r.stderr || "").trim()}`);
  return r.stdout;
}
const lines = (s: string) => s.split("\n").filter(Boolean);

/** The commit the branch left: merge-base of HEAD and the base ref. */
export function resolveBase(root: string, explicit = process.env.APX_CHECK_BASE): string {
  const candidates = explicit ? [explicit] : ["origin/staging", "staging"];
  for (const ref of candidates) {
    const ok = spawnSync("git", ["rev-parse", "-q", "--verify", `${ref}^{commit}`], { cwd: root });
    if (ok.status === 0) return git(root, ["merge-base", "HEAD", ref]).trim();
  }
  throw new Error(`no base to compare with (${candidates.join(", ")}); pass --base <ref>`);
}

/** Every file changed since `base`: committed, edited, staged, new and deleted. */
export function changedFiles(root: string, base: string): string[] {
  const changed = new Set([
    ...lines(git(root, ["diff", "--name-only", "--no-renames", base])),
    ...lines(git(root, ["ls-files", "--others", "--exclude-standard"])),
  ]);
  return [...changed].sort();
}

/** The repo's code files, tracked and new. */
export function codeFiles(root: string): string[] {
  return lines(git(root, ["ls-files", "--cached", "--others", "--exclude-standard"]))
    .filter((f) => CODE.test(f) && !/(^|\/)(dist|node_modules)\//.test(f) && fs.existsSync(path.join(root, f)))
    .sort();
}

// `import … from`, `export … from`, `import "x"`; group 1 marks `import type` / `export type`, erased at run time.
const STATEMENT = /\b(?:import|export)(\s+type\b)?\s*(?:[^;'"`]*?\bfrom\s*)?["']([^"']+)["']/g;
const DYNAMIC = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
// A file named in a string (`path.join(import.meta.dirname, "main.ts")`, a child process's entry): a test that runs it.
const NAMED = /["'`]([^"'`\s$*{}]+\.(?:ts|tsx|mts|mjs))["'`]/g;
const TEST_FILE = /\.test\.[cm]?tsx?$/;
const COVERS = /\/\/\s*covers:\s*([^\s,]+\.(?:ts|tsx|mts|mjs))/g;
const TEST_SIDE = /\.(?:test|spec|test-support)\.[cm]?tsx?$|^e2e\/|(^|\/)(testkit|fixtures)\//;

export type Workspace = { name: string; dir: string; exports: Record<string, string> | undefined };

function exportTarget(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    return exportTarget(v.import ?? v.default ?? v.types);
  }
  return undefined;
}

export function workspaces(root: string): Workspace[] {
  const out: Workspace[] = [];
  for (const group of ["apps", "packages"])
    for (const entry of fs.readdirSync(path.join(root, group), { withFileTypes: true })) {
      const file = path.join(root, group, entry.name, "package.json");
      if (!entry.isDirectory() || !fs.existsSync(file)) continue;
      const pkg = JSON.parse(fs.readFileSync(file, "utf8")) as { name?: string; exports?: unknown; main?: string };
      if (!pkg.name) continue;
      let exports: Record<string, string> | undefined;
      const raw = pkg.exports ?? pkg.main;
      if (typeof raw === "string") exports = { ".": raw };
      else if (raw && typeof raw === "object") {
        exports = {};
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          const t = exportTarget(v);
          if (t) exports[k] = t;
        }
      }
      out.push({ name: pkg.name, dir: `${group}/${entry.name}`, exports });
    }
  return out;
}

export type Graph = {
  /** For each file, the files that load it when they run. */
  runtime: Map<string, Set<string>>;
  /** The same plus type-only imports: what the type checker reads. */
  types: Map<string, Set<string>>;
};

/**
 * The import graph backwards: for each file, the files that import it (or, in tests, name it). A workspace package
 * exported from its build (`dist/`) is one node every file of the package feeds, so its sources reach its importers.
 */
export function reverseGraph(
  files: readonly string[],
  packages: readonly Workspace[],
  read: (file: string) => string,
): Graph {
  const known = new Set(files);
  const graph: Graph = { runtime: new Map(), types: new Map() };
  const add = (map: Map<string, Set<string>>, dep: string, from: string) => {
    const set = map.get(dep) ?? new Set<string>();
    map.set(dep, set);
    set.add(from);
  };
  const edge = (dep: string, from: string, typeOnly = false) => {
    if (dep === from) return;
    add(graph.types, dep, from);
    if (!typeOnly) add(graph.runtime, dep, from);
  };
  const file = (candidate: string) => {
    const p = posix(path.posix.normalize(candidate));
    if (known.has(p)) return p;
    const bare = p.replace(/\.(?:js|mjs)$/, "");
    for (const ext of EXTENSIONS) if (known.has(bare + ext)) return bare + ext;
    return undefined;
  };
  const byName = new Map(packages.map((p) => [p.name, p]));
  const built = new Set<string>();
  const resolvePackage = (spec: string): string | undefined => {
    const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    const pkg = name ? byName.get(name) : undefined;
    if (!pkg) return undefined;
    const sub = spec.slice(pkg.name.length);
    const target = pkg.exports?.[`.${sub}`] ?? pkg.exports?.[`./${sub.slice(1)}`];
    if (target) {
      const resolved = file(path.posix.join(pkg.dir, target));
      if (resolved) return resolved;
      built.add(pkg.dir);
      return `pkg:${pkg.dir}`;
    }
    return sub ? file(path.posix.join(pkg.dir, sub.slice(1))) : undefined;
  };
  for (const from of files) {
    let text: string;
    try {
      text = read(from);
    } catch {
      continue;
    }
    const dir = path.posix.dirname(from);
    const resolve = (spec: string) => (spec.startsWith(".") ? file(path.posix.join(dir, spec)) : resolvePackage(spec));
    for (const m of text.matchAll(STATEMENT)) {
      const dep = resolve(m[2] ?? "");
      if (dep) edge(dep, from, Boolean(m[1]));
    }
    for (const m of text.matchAll(DYNAMIC)) {
      const dep = resolve(m[1] ?? "");
      if (dep) edge(dep, from);
    }
    // Only a test's own child process: product code naming an entry (the core starting the CLI) would make every
    // test that loads it reach that entry's whole graph.
    if (!TEST_SIDE.test(from)) continue;
    for (const m of text.matchAll(NAMED)) {
      const spec = m[1] ?? "";
      const dep = file(path.posix.join(dir, spec)) ?? file(spec);
      if (dep) edge(dep, from);
    }
    // A test that reaches its module only through a hub's harness: named after it (`inputs-retire.test.ts` for
    // `inputs.ts`) or saying so (`// covers: inputs.ts`).
    if (!TEST_FILE.test(from)) continue;
    for (const m of text.matchAll(COVERS)) {
      const dep = file(path.posix.join(dir, m[1] ?? "")) ?? file(m[1] ?? "");
      if (dep) edge(dep, from);
    }
    const name = path.posix.basename(from);
    for (const sep of name.matchAll(/[-._]/g)) {
      const dep = sep.index ? file(path.posix.join(dir, name.slice(0, sep.index))) : undefined;
      if (dep && dep !== from) edge(dep, from);
    }
  }
  for (const dir of built) for (const f of files) if (under(dir, f)) edge(f, `pkg:${dir}`);
  return graph;
}

/**
 * Every file that reaches one of `changed` through the graph, the changed ones included. A file in `stop` is reached
 * but not gone through, unless it changed itself.
 */
export function reach(
  rev: ReadonlyMap<string, ReadonlySet<string>>,
  changed: Iterable<string>,
  stop: ReadonlySet<string> = new Set(),
): Set<string> {
  const start = new Set(changed);
  const seen = new Set<string>();
  const queue = [...start];
  while (queue.length) {
    const f = queue.pop() as string;
    if (seen.has(f)) continue;
    seen.add(f);
    if (stop.has(f) && !start.has(f)) continue;
    for (const by of rev.get(f) ?? []) if (!seen.has(by)) queue.push(by);
  }
  return seen;
}

export type Change = {
  /** Changed files every check stands on: the layer runs whole. */
  global: string[];
  /** Changed code files, the graph's starting points. */
  code: string[];
  /** Changed files that are not code but sit in a package (fixtures, skills, styles): that package's tests run. */
  packageData: string[];
  /** Changed files no unit test reads (docs, plans, CI). */
  quiet: string[];
};

export function classify(changed: readonly string[]): Change {
  const out: Change = { global: [], code: [], packageData: [], quiet: [] };
  for (const f of changed) {
    if (GLOBAL.some((re) => re.test(f))) out.global.push(f);
    else if (CODE.test(f)) out.code.push(f);
    else if (NO_TESTS.some((re) => re.test(f))) out.quiet.push(f);
    else out.packageData.push(f);
  }
  return out;
}

export type TestPlan = { whole: boolean; suites: Suite[] };

/** Every package's tests, with the repo scripts' own as files (they run whole in a full run). */
export function testSuites(root: string): Suite[] {
  return suites(root).map((s) =>
    s.dir === "." && "whole" in s
      ? {
          dir: ".",
          before: [],
          flags: parseTestScript(s.whole)?.flags ?? [],
          files: fs.globSync("scripts/*.test.ts", { cwd: root }).map(posix).sort(),
        }
      : s,
  );
}

/**
 * The names a test would use to read a data file: its own, its folder's and the package's top folder it sits in
 * (`SKILL.md`, `apx-flows`, `skills`). Names under four letters say too little to go by.
 */
export function dataNames(pkgDir: string, file: string): string[] {
  const rel = path.posix.relative(pkgDir, file).split("/");
  const inner = rel[0] === "src" ? rel.slice(1) : rel;
  const names = [inner.at(-1), inner.at(-2), inner.length > 2 ? inner[0] : undefined];
  return [...new Set(names.filter((n): n is string => Boolean(n && n.length >= 4)))];
}

/**
 * The test files to run: those that reach a changed file and, for a changed data file (a fixture, skill or style, read
 * by path rather than imported), the package's tests that name it; the whole package's when none does.
 */
export function pickTests(
  all: readonly Suite[],
  change: Change,
  reached: ReadonlySet<string>,
  read: (file: string) => string,
): TestPlan {
  if (change.global.length) return { whole: true, suites: [...all] };
  const picked: Suite[] = [];
  for (const s of all) {
    // The repo scripts' tests read only their own data (scripts/*.json); the gates read the rest of the repo.
    const data = change.packageData.filter((f) => (s.dir === "." ? under("scripts", f) : under(s.dir, f)));
    if ("whole" in s) {
      if (data.length || change.code.some((f) => under(s.dir, f))) picked.push(s);
      continue;
    }
    const full = (f: string) => posix(path.posix.join(s.dir, f));
    // Styles no test names are the UI gate's and the budgets' to check, wherever they sit.
    const style = (d: string) => d.endsWith(".css");
    const naming = (f: string) => {
      const text = read(full(f));
      const near = (d: string) => !style(d) && under(path.posix.dirname(d), full(f));
      return data.some((d) => near(d) || dataNames(s.dir, d).some((n) => text.includes(n)));
    };
    const byData = data.length ? s.files.filter(naming) : [];
    const unread = data.length > 0 && !byData.length && !data.every(style);
    const files = unread ? s.files : s.files.filter((f) => reached.has(full(f)) || byData.includes(f));
    if (files.length) picked.push({ ...s, files });
  }
  return { whole: false, suites: picked };
}

/** The TypeScript projects: each workspace package with a typecheck script, and the repo's own tsconfig folders. */
export function typeProjects(root: string): { dir: string; command: string }[] {
  const out: { dir: string; command: string }[] = [];
  for (const w of workspaces(root)) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, w.dir, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    const script = pkg.scripts?.typecheck;
    if (script && w.dir !== "apps/mobile") out.push({ dir: w.dir, command: `pnpm --filter ${w.name} typecheck` });
  }
  for (const dir of ["e2e", "prototypes/vm-desktop", "apps/chrome-extension", "firebase"])
    if (fs.existsSync(path.join(root, dir, "tsconfig.json"))) out.push({ dir, command: `pnpm exec tsc -p ${dir}` });
  return out;
}

export function pickProjects<T extends { dir: string }>(
  projects: readonly T[],
  files: readonly string[],
  change: Change,
  reached: ReadonlySet<string>,
): T[] {
  if (change.global.length) return [...projects];
  // A project checks its own files, so it is affected when one of them reaches a change.
  const owner = (f: string) =>
    projects
      .filter((p) => under(p.dir, f))
      .sort((a, b) => b.dir.length - a.dir.length)
      .at(0);
  const hit = new Set<string>();
  for (const f of files) if (reached.has(f)) hit.add(owner(f)?.dir ?? "");
  return projects.filter((p) => hit.has(p.dir));
}

const SPEC = /^e2e\/specs\/.+\.spec\.ts$/;
const WHOLE_E2E = /^(pnpm-lock\.yaml|package\.json|playwright\.config\.ts)$/;
/** The parts CI splits the panel specs into (verify.yml), each with its own core. */
const E2E_PARTS = 8;

/**
 * The panel specs to run: those that load a change made in e2e/, or every spec when the sandbox they all run in
 * changed (e2e/env.ts and what it starts, which no spec imports). Playwright runs the setup project first.
 */
export function pickSpecs(
  files: readonly string[],
  change: Change,
  reached: ReadonlySet<string>,
  sandboxChanged: boolean,
): string[] {
  const specs = files.filter((f) => SPEC.test(f));
  if (sandboxChanged || [...change.global, ...change.code].some((f) => WHOLE_E2E.test(f))) return specs;
  return specs.filter((f) => reached.has(f));
}

/** Whether the lightness budgets have something new to measure. */
export function panelChanged(change: Change): boolean {
  return [...change.code, ...change.packageData, ...change.global].some((f) =>
    /^(apps\/web|packages\/ui|packages\/surfaces)\/|^scripts\/perf/.test(f),
  );
}

/** Says why a step has nothing to run; the step passes. */
function say(text: string): number {
  console.log(text);
  return 0;
}

function run(command: string, cwd: string): number {
  return spawnSync(command, { cwd, stdio: "inherit", shell: true }).status ?? 1;
}

/** Runs node --test over `files` in `lanes` processes side by side, each with the package's flags. */
async function runLanes(cwd: string, flags: string[], files: string[], lanes: number): Promise<string[]> {
  if (lanes <= 1 || files.length < lanes * 4) return runFiles(cwd, flags, files).failed;
  const parts = Array.from({ length: lanes }, (_, i) => files.filter((_, n) => n % lanes === i));
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const results = await Promise.all(
    parts.map(
      (part, i) =>
        new Promise<string[]>((resolve) => {
          const child = spawn(process.execPath, ["--test", ...flags, "--test-reporter=spec", ...part], {
            cwd,
            env,
            stdio: ["ignore", "pipe", "pipe"],
          });
          const tag = `[${i + 1}/${lanes}] `;
          for (const stream of [child.stdout, child.stderr])
            readline.createInterface({ input: stream }).on("line", (l) => process.stdout.write(`${tag}${l}\n`));
          child.on("close", (code) => resolve(code === 0 ? [] : [`part ${i + 1}/${lanes}`]));
        }),
    ),
  );
  return results.flat();
}

type Context = {
  base: string;
  changed: string[];
  change: Change;
  files: string[];
  /** What the unit tests load that reaches a change. */
  reached: Set<string>;
  /** What the type checker reads that reaches a change. */
  typed: Set<string>;
  /** What the panel specs load that reaches a change made in e2e/: the app they drive is not followed. */
  specs: Set<string>;
  /** A changed e2e file the sandbox loads (e2e/env.ts) or no spec does: every spec runs in it. */
  sandboxChanged: boolean;
};

function context(root: string, base: string, only: string[] | undefined, wide: boolean): Context {
  const changed = only ?? changedFiles(root, base);
  const change = classify(changed);
  const files = codeFiles(root);
  // A deleted file stays in the graph so the files still importing it are reached.
  const deleted = change.code.filter((f) => !fs.existsSync(path.join(root, f)));
  const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
  const graph = reverseGraph([...files, ...deleted], workspaces(root), read);
  const e2e = change.code.filter((f) => under("e2e", f) && !/^e2e\/(desktop|install|preview)\//.test(f));
  return {
    base,
    changed,
    change,
    files,
    // A change to a hub itself reaches everything that goes through it.
    reached: reach(graph.runtime, change.code, wide || change.code.some((f) => HUBS.has(f)) ? new Set() : HUBS),
    typed: reach(graph.types, change.code),
    specs: reach(graph.runtime, e2e),
    sandboxChanged: e2e.some((f) => {
      if (SPEC.test(f)) return false;
      const by = reach(graph.runtime, [f]);
      return by.has("e2e/env.ts") || ![...by].some((g) => SPEC.test(g));
    }),
  };
}

function summary(c: Context): string {
  const n = c.changed.length;
  const head = `${n} file${n === 1 ? "" : "s"} changed since ${c.base.slice(0, 9)}`;
  return c.change.global.length ? `${head}; ${c.change.global.join(", ")} changed: running whole` : head;
}

async function main(argv: string[]): Promise<number> {
  const root = path.resolve(import.meta.dirname, "..");
  const value = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  // --files a,b: what those files would reach, whatever changed (to ask before editing a shared file).
  const only = value("--files")
    ?.split(",")
    .map((f) => posix(f.trim()))
    .filter(Boolean);
  const base = only ? "HEAD" : resolveBase(root, value("--base"));
  const what = argv.find((a, i) => !a.startsWith("-") && !["--base", "--files"].includes(argv[i - 1] ?? "")) ?? "list";
  const c = context(root, base, only, argv.includes("--wide") || Boolean(process.env.APX_CHECK_WIDE));
  const tests = pickTests(testSuites(root), c.change, c.reached, (f) => fs.readFileSync(path.join(root, f), "utf8"));
  const projects = pickProjects(typeProjects(root), c.files, c.change, c.typed);
  const allSpecs = argv.includes("--all") || Boolean(process.env.APX_CHECK_E2E);
  const specs = allSpecs ? ["(every spec)"] : pickSpecs(c.files, c.change, c.specs, c.sandboxChanged);
  const count = tests.suites.reduce((n, s) => n + ("whole" in s ? 1 : s.files.length), 0);
  console.log(summary(c));

  switch (what) {
    case "list": {
      for (const f of c.changed) console.log(`  ${f}`);
      console.log(`typecheck: ${projects.map((p) => p.dir).join(", ") || "nothing"}`);
      console.log(`unit tests: ${count ? "" : "nothing"}`);
      for (const s of tests.suites)
        console.log(
          `  ${s.dir}: ${"whole" in s ? s.whole : s.files.length > 8 ? `${s.files.length} files` : s.files.join(" ")}`,
        );
      console.log(`e2e: ${specs.join(" ") || "nothing"}`);
      console.log(`perf: ${panelChanged(c.change) ? "yes" : "no"}`);
      return 0;
    }
    case "typecheck": {
      if (!projects.length) return say("typecheck: nothing reaches the change");
      const needsUi = projects.some((p) => /^(apps\/web|packages\/ui|apps\/desktop|e2e)$/.test(p.dir));
      if (needsUi && run("pnpm --filter @apx/ui build", root)) return 1;
      for (const p of projects) {
        console.log(`\n${p.dir}: ${p.command}`);
        if (run(p.command, root)) return 1;
      }
      return 0;
    }
    case "test": {
      if (!count) return say("unit tests: nothing reaches the change");
      console.log(`unit tests: ${count} file${count === 1 ? "" : "s"} in ${tests.suites.map((s) => s.dir).join(", ")}`);
      const lanes =
        Number(process.env.APX_TEST_SHARDS || 0) || Math.max(1, Math.min(4, Math.floor(os.cpus().length / 3)));
      const failed: string[] = [];
      // Every package's step before its tests: another package's tests may read what it builds (the design system).
      for (const s of suites(root))
        if (!("whole" in s)) for (const cmd of s.before) if (run(cmd, path.join(root, s.dir))) return 1;
      for (const s of tests.suites) {
        const cwd = path.join(root, s.dir);
        console.log(`\n${s.dir}: ${"whole" in s ? s.whole : `${s.files.length} files`}`);
        if ("whole" in s) {
          if (run(s.whole, cwd)) failed.push(s.dir);
          continue;
        }
        const bad = await runLanes(cwd, s.flags, s.files, lanes);
        if (bad.length) failed.push(`${s.dir} (${bad.join(", ")})`);
      }
      if (failed.length) console.error(`\nFailed: ${failed.join(", ")}`);
      return failed.length ? 1 : 0;
    }
    case "e2e": {
      if (!specs.length) return say("e2e: no spec reaches the change (pnpm check --e2e runs them all)");
      if (run("pnpm build:web", root)) return 1;
      const all = allSpecs || specs.length === c.files.filter((f) => SPEC.test(f)).length;
      if (!all) return run(`pnpm exec playwright test ${specs.join(" ")} --project chromium`, root);
      // Every spec runs in CI's parts, each with a core of its own: one core through all of them over an hour
      // gathers state no part ever has, and specs that pass in CI fail there.
      const failed: string[] = [];
      for (let i = 1; i <= E2E_PARTS; i++) {
        console.log(`\ne2e part ${i}/${E2E_PARTS}`);
        if (run(`pnpm exec playwright test --project chromium --shard ${i}/${E2E_PARTS}`, root)) failed.push(`${i}`);
      }
      if (failed.length) console.error(`\nFailed e2e parts: ${failed.join(", ")}/${E2E_PARTS}`);
      return failed.length ? 1 : 0;
    }
    case "perf":
      if (!panelChanged(c.change)) return say("perf: the panel did not change");
      return run("pnpm perf", root);
    default:
      console.error(`unknown: ${what} (list | typecheck | test | e2e | perf)`);
      return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: Error) => {
      console.error(`affected: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
