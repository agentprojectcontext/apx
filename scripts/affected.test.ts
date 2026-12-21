import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../apps/core/src/testkit/platform.ts";
import {
  type Change,
  changedFiles,
  classify,
  dataNames,
  pickProjects,
  pickSpecs,
  pickTests,
  reach,
  resolveBase,
  reverseGraph,
  testSuites,
  type Workspace,
} from "./affected.ts";
import { suites as allSuites, parseTestScript, type Suite } from "./test-shard.ts";
import { plans } from "./verify.ts";

const repo: Record<string, string> = {
  "packages/protocol/src/index.ts": 'export * from "./methods.ts";\n',
  "packages/protocol/src/methods.ts": "export const methods = {};\n",
  "packages/protocol/src/client.ts": "export class Client {}\n",
  "packages/ui/src/Button.tsx": "export const Button = 1;\n",
  "packages/ui/src/index.ts": 'export { Button } from "./Button";\n',
  "apps/core/src/server.ts": 'import { a } from "./domain/a.ts";\nimport { b } from "./domain/b.ts";\n',
  "apps/core/src/domain/a.ts": 'import { methods } from "@apx/protocol";\nexport const a = methods;\n',
  "apps/core/src/domain/b.ts": 'import type { Client } from "@apx/protocol/client";\nexport const b = 1;\n',
  "apps/core/src/domain/a.test.ts": 'import { a } from "./a.ts";\n',
  "apps/core/src/server.test.ts": 'import "./server.ts";\n',
  "apps/core/src/cli.test.ts": 'const entry = path.join(import.meta.dirname, "../../terminal/src/main.ts");\n',
  "apps/core/src/runs-cli.ts": 'const entry = "../../terminal/src/main.ts";\n',
  "apps/terminal/src/main.ts": "export {};\n",
  "apps/web/src/Chat.tsx": 'import { Button } from "@apx/ui";\nimport { lazy } from "./lazy";\n',
  "apps/web/src/lazy.ts": 'export const lazy = () => import("./Late.tsx");\n',
  "apps/web/src/Late.tsx": "export default 1;\n",
  "apps/web/src/Chat.test.ts": 'import "./Chat.tsx";\n',
  "apps/core/src/engine/testkit.ts": 'import "../server.ts";\n',
  "apps/core/src/engine/inputs.ts": "export {};\n",
  "apps/core/src/engine/recovery.ts": "export {};\n",
  "apps/core/src/engine/inputs-retire.test.ts": 'import "./testkit.ts";\n',
  "apps/core/src/engine/stop.test.ts": '// covers: recovery.ts\nimport "./testkit.ts";\n',
};
const packages: Workspace[] = [
  {
    name: "@apx/protocol",
    dir: "packages/protocol",
    exports: { ".": "./src/index.ts", "./client": "./src/client.ts" },
  },
  { name: "@apx/ui", dir: "packages/ui", exports: { ".": "./dist/index.js" } },
];
const graph = () => reverseGraph(Object.keys(repo), packages, (f) => repo[f] ?? "");
const change = (over: Partial<Change>): Change => ({ global: [], code: [], packageData: [], quiet: [], ...over });

test("script builds keep one file per lane in both full and affected runs", async () => {
  await using dir = tempDir("apx-script-lanes-");
  for (const folder of ["apps", "packages", "scripts"]) fs.mkdirSync(path.join(dir.path, folder));
  for (const file of ["a.test.ts", "b.test.ts"]) fs.writeFileSync(path.join(dir.path, "scripts", file), "");
  const whole = allSuites(dir.path).at(-1);
  assert.ok(whole && "whole" in whole);
  assert.deepEqual(parseTestScript(whole.whole)?.flags, ["--test-concurrency=1"]);
  const selected = testSuites(dir.path).at(-1);
  assert.ok(selected && !("whole" in selected));
  assert.deepEqual(selected.flags, ["--test-concurrency=1"]);
  assert.deepEqual(selected.files, ["scripts/a.test.ts", "scripts/b.test.ts"]);
});

test("a change reaches what imports it, through packages, extensionless and dynamic imports", () => {
  const g = graph();
  const fromMethods = reach(g.runtime, ["packages/protocol/src/methods.ts"]);
  for (const f of ["packages/protocol/src/index.ts", "apps/core/src/domain/a.ts", "apps/core/src/domain/a.test.ts"])
    assert.ok(fromMethods.has(f), f);
  // The design system is imported from its build: any of its sources reaches its importers.
  assert.ok(reach(g.runtime, ["packages/ui/src/Button.tsx"]).has("apps/web/src/Chat.test.ts"));
  assert.ok(reach(g.runtime, ["apps/web/src/Late.tsx"]).has("apps/web/src/Chat.test.ts"));
});

test("a type-only import reaches the type checker, not the tests", () => {
  const g = graph();
  assert.equal(reach(g.runtime, ["packages/protocol/src/client.ts"]).has("apps/core/src/domain/b.ts"), false);
  assert.ok(reach(g.types, ["packages/protocol/src/client.ts"]).has("apps/core/src/domain/b.ts"));
});

test("an entry named in a string counts from a test, never from product code", () => {
  const by = reach(graph().runtime, ["apps/terminal/src/main.ts"]);
  assert.ok(by.has("apps/core/src/cli.test.ts"));
  assert.equal(by.has("apps/core/src/runs-cli.ts"), false);
});

test("a hub is reached but not gone through, unless it changed itself", () => {
  const g = graph();
  const hubs = new Set(["apps/core/src/server.ts"]);
  const near = reach(g.runtime, ["apps/core/src/domain/a.ts"], hubs);
  assert.ok(near.has("apps/core/src/domain/a.test.ts"));
  assert.equal(near.has("apps/core/src/server.test.ts"), false);
  assert.ok(reach(g.runtime, ["apps/core/src/server.ts"], hubs).has("apps/core/src/server.test.ts"));
});

test("a test that loads its module only through a hub's harness is reached by its name or a covers line", () => {
  const g = graph();
  const hubs = new Set(["apps/core/src/server.ts", "apps/core/src/engine/testkit.ts"]);
  assert.ok(
    reach(g.runtime, ["apps/core/src/engine/inputs.ts"], hubs).has("apps/core/src/engine/inputs-retire.test.ts"),
  );
  const byRecovery = reach(g.runtime, ["apps/core/src/engine/recovery.ts"], hubs);
  assert.ok(byRecovery.has("apps/core/src/engine/stop.test.ts"));
  assert.equal(byRecovery.has("apps/core/src/engine/inputs-retire.test.ts"), false);
});

test("changed files sort into what runs whole, code, package data and what no test reads", () => {
  const c = classify([
    "pnpm-lock.yaml",
    "apps/web/package.json",
    "apps/core/tsconfig.json",
    "scripts/test-shard.ts",
    "apps/core/src/domain/a.ts",
    "apps/core/src/skills/apx/apx-flows/SKILL.md",
    "rules/TESTING.md",
    "README.md",
  ]);
  assert.deepEqual(c.global, [
    "pnpm-lock.yaml",
    "apps/web/package.json",
    "apps/core/tsconfig.json",
    "scripts/test-shard.ts",
  ]);
  assert.deepEqual(c.code, ["apps/core/src/domain/a.ts"]);
  assert.deepEqual(c.packageData, ["apps/core/src/skills/apx/apx-flows/SKILL.md"]);
  assert.deepEqual(c.quiet, ["rules/TESTING.md", "README.md"]);
});

const suites: Suite[] = [
  {
    dir: "apps/core",
    before: [],
    flags: ["--test-concurrency=1"],
    files: ["src/domain/a.test.ts", "src/skills.test.ts", "src/server.test.ts"],
  },
  { dir: "apps/web", before: [], flags: [], files: ["src/Chat.test.ts"] },
  { dir: "apps/mobile", whole: "npm test" },
];
const texts: Record<string, string> = {
  "apps/core/src/skills.test.ts": 'const dir = path.join(root, "skills");\n',
  "apps/core/src/domain/a.test.ts": "",
  "apps/core/src/server.test.ts": "",
  "apps/web/src/Chat.test.ts": "",
};
const read = (f: string) => texts[f] ?? "";

test("tests run for the code they load, keeping each package's flags", () => {
  const plan = pickTests(
    suites,
    change({ code: ["apps/core/src/domain/a.ts"] }),
    new Set(["apps/core/src/domain/a.test.ts"]),
    read,
  );
  assert.deepEqual(plan.suites, [{ ...suites[0], files: ["src/domain/a.test.ts"] }]);
  assert.equal(plan.whole, false);
  assert.deepEqual(pickTests(suites, change({ global: ["pnpm-lock.yaml"] }), new Set(), read).suites, suites);
  assert.deepEqual(pickTests(suites, change({ quiet: ["rules/TESTING.md"] }), new Set(), read).suites, []);
});

test("a data file runs the tests that name it; the whole package when none does, never for styles", () => {
  const skill = "apps/core/src/skills/apx/apx-flows/SKILL.md";
  assert.deepEqual(dataNames("apps/core", skill), ["SKILL.md", "apx-flows", "skills"]);
  const named = pickTests(suites, change({ packageData: [skill] }), new Set(), read);
  assert.deepEqual(named.suites, [{ ...suites[0], files: ["src/skills.test.ts"] }]);
  const unnamed = pickTests(suites, change({ packageData: ["apps/core/src/voice/lines.json"] }), new Set(), read);
  assert.deepEqual(unnamed.suites, [suites[0]]);
  assert.deepEqual(pickTests(suites, change({ packageData: ["apps/web/src/styles.css"] }), new Set(), read).suites, []);
  assert.deepEqual(pickTests(suites, change({ code: ["apps/mobile/src/App.tsx"] }), new Set(), read).suites, [
    suites[2],
  ]);
});

test("a TypeScript project is checked when one of its own files reaches a change", () => {
  const projects = [{ dir: "apps/core" }, { dir: "apps/web" }, { dir: "e2e" }];
  const g = graph();
  const files = Object.keys(repo);
  const typed = reach(g.types, ["packages/protocol/src/client.ts"]);
  assert.deepEqual(pickProjects(projects, files, change({ code: ["packages/protocol/src/client.ts"] }), typed), [
    { dir: "apps/core" },
  ]);
  assert.deepEqual(pickProjects(projects, files, change({ global: ["pnpm-lock.yaml"] }), new Set()), projects);
});

test("panel specs run for their own changes, all of them for the sandbox's or the lockfile's", () => {
  const files = ["e2e/specs/01-setup.spec.ts", "e2e/specs/02-chat.spec.ts", "e2e/env.ts"];
  assert.deepEqual(
    pickSpecs(files, change({ code: ["e2e/specs/02-chat.spec.ts"] }), new Set(["e2e/specs/02-chat.spec.ts"]), false),
    ["e2e/specs/02-chat.spec.ts"],
  );
  assert.deepEqual(
    pickSpecs(files, change({ code: ["e2e/env.ts"] }), new Set(["e2e/env.ts"]), true),
    files.slice(0, 2),
  );
  assert.deepEqual(pickSpecs(files, change({ global: ["pnpm-lock.yaml"] }), new Set(), false), files.slice(0, 2));
  assert.deepEqual(pickSpecs(files, change({ code: ["apps/web/src/Chat.tsx"] }), new Set(), false), []);
});

test("the changed files are the branch's commits since it left the base, its edits and its new files", async () => {
  await using dir = tempDir("apx-affected-");
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd: dir.path, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const write = (f: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir.path, f)), { recursive: true });
    fs.writeFileSync(path.join(dir.path, f), text);
  };
  git("init", "-q", "-b", "staging");
  git("config", "user.email", "user@example.com");
  git("config", "user.name", "Acme");
  write("a.ts", "1");
  write("b.ts", "1");
  git("add", ".");
  git("commit", "-qm", "base");
  git("switch", "-qc", "fix/x");
  write("a.ts", "2");
  git("commit", "-qam", "branch");
  git("switch", "-q", "staging");
  write("c.ts", "1");
  git("add", ".");
  git("commit", "-qm", "staging moved on");
  git("switch", "-q", "fix/x");
  write("b.ts", "2");
  write("new.ts", "1");
  git("update-ref", "refs/remotes/origin/staging", "HEAD");
  assert.throws(() => resolveBase(dir.path, ""), /no base to compare with/);
  git("branch", "main", "HEAD");
  assert.equal(resolveBase(dir.path, ""), git("rev-parse", "HEAD"));
  git("update-ref", "refs/remotes/origin/main", "staging");
  const base = resolveBase(dir.path, "");
  assert.equal(base, git("rev-parse", "staging~1"));
  assert.equal(resolveBase(dir.path, "origin/staging"), git("rev-parse", "HEAD"));
  assert.throws(() => resolveBase(dir.path, "missing"), /no base to compare with/);
  assert.deepEqual(changedFiles(dir.path, base), ["a.ts", "b.ts", "new.ts"]);
});

test("pnpm check runs the gates, then only what the changes reach", () => {
  assert.deepEqual(plans(0).check, [
    "pnpm check:static",
    "node scripts/affected.ts typecheck",
    "node scripts/affected.ts test",
    "node scripts/affected.ts e2e",
    "node scripts/affected.ts perf",
  ]);
});
