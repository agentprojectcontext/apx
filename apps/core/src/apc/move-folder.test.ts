import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { ApxClient } from "@apx/protocol/client";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, removeDir, tempDir, waitFor } from "../testkit/platform.ts";
import { moveLegacyFolder } from "./folder.ts";
import { folderVersions, keepVersions } from "./folder-versions.ts";
import { readProjectFiles } from "./project-reader.ts";

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

function project(root: string, dir: string) {
  write(path.join(root, "AGENTS.md"), "# Northwind\n");
  write(path.join(root, dir, "project.json"), JSON.stringify({ name: "Northwind", apx_id: "abc123def456" }));
  write(path.join(root, dir, "agents", "arch.md"), "---\nname: Arch\nrole: Architect\n---\n\nKeep it simple.\n");
  write(path.join(root, dir, "agents", "ceo.md"), "---\nname: Ceo\nrole: Chief Executive\n---\n\nDecide.\n");
}

const agentsOf = async (client: ApxClient, project: string) =>
  (await client.call("agents.list", {})).agents
    .filter((a) => a.project_id === project)
    .map((a) => a.slug)
    .sort();

/** The tray's notices about moving that project's folder. */
const notices = async (client: ApxClient, project: string) =>
  (await client.call("notifications.list", {})).notifications.filter((n) => n.ref === `agent-folder:${project}`);

test("registering a project that still has .apc/ moves it to .apx/ and tells the owner once", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")), projectWatchTimers: manualTimers() });
  await using dir = tempDir("apx-move-");
  const root = dir.path;
  try {
    project(root, ".apx");
    await env.client.call("projects.register", { path: root });
    assert.deepEqual(await agentsOf(env.client, "p_abc123def456"), ["arch", "ceo"]);
    assert.deepEqual(await notices(env.client, "p_abc123def456"), [], "nothing moved, nothing told");

    // The same folder as an earlier version left it.
    fs.renameSync(path.join(root, ".apx"), path.join(root, ".apc"));
    const r = await env.client.call("projects.register", { path: root });
    assert.equal(r.project.legacy_folder, undefined);
    assert.ok(!fs.existsSync(path.join(root, ".apc")));
    assert.ok(fs.existsSync(path.join(root, ".apx", "agents", "arch.md")));
    assert.deepEqual(await agentsOf(env.client, "p_abc123def456"), ["arch", "ceo"], "the same agents, none archived");
    const told = await notices(env.client, "p_abc123def456");
    assert.equal(told.length, 1);
    assert.equal(told[0]?.level, "info");
    assert.match(told[0]?.title ?? "", /\.apx\//);

    await env.client.call("projects.register", { path: root });
    assert.equal((await notices(env.client, "p_abc123def456")).length, 1, "a second register has nothing to tell");
  } finally {
    await env.core.close();
  }
});

test("at start, every project that still has .apc/ is moved and told", async () => {
  await using dir = tempDir("apx-move-start-");
  const root = dir.path;
  project(root, ".apx");
  const first = await startCore({ llm: scriptedLlm(() => say("ok")) });
  try {
    await first.client.call("projects.register", { path: root });
  } finally {
    await first.core.close();
  }
  fs.renameSync(path.join(root, ".apx"), path.join(root, ".apc"));
  const env = await startCore({
    llm: scriptedLlm(() => say("ok")),
    home: first.home,
    projectRead: async (folder) => readProjectFiles(folder),
  });
  try {
    await waitFor(
      async () => (await notices(env.client, "p_abc123def456")).length === 1,
      "the move at start to be told",
    );
    assert.ok(!fs.existsSync(path.join(root, ".apc")));
    assert.deepEqual(await agentsOf(env.client, "p_abc123def456"), ["arch", "ceo"]);
  } finally {
    await env.core.close();
    await first.cleanup();
  }
});

test("a project whose .apc/ cannot be moved keeps working from it, says why, and moves on a retry", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")), projectWatchTimers: manualTimers() });
  await using dir = tempDir("apx-move-fail-");
  const root = dir.path;
  try {
    project(root, ".apc");
    write(path.join(root, ".apx"), "a file, not a folder");
    const r = await env.client.call("projects.register", { path: root });
    assert.equal(r.project.legacy_folder, true);
    assert.equal(r.project.name, "Northwind", "read from .apc/");
    assert.deepEqual(await agentsOf(env.client, r.project.id), ["arch", "ceo"]);
    const [failed] = await notices(env.client, r.project.id);
    assert.equal(failed?.level, "warn");
    assert.match(failed?.body ?? "", /a file named \.apx is in the way/);

    // Its settings still save, where its files are.
    await env.client.call("projects.update", { project: r.project.id, name: "Northwind Labs" });
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, ".apc", "project.json"), "utf8")).name, "Northwind Labs");

    fs.rmSync(path.join(root, ".apx"));
    const moved = await env.client.call("projects.move_folder", { project: r.project.id });
    assert.deepEqual([moved.files, moved.done, moved.agents], [3, true, 2]);
    assert.equal(moved.project.legacy_folder, undefined);
    const told = await notices(env.client, r.project.id);
    assert.deepEqual(
      told.map((n) => n.level),
      ["info"],
      "the warning is replaced by the move",
    );
  } finally {
    await env.core.close();
  }
});

test("a folder that holds APX's own home is never a project: not registered, created or moved into", async () => {
  await using dir = tempDir("apx-move-home-");
  // The real layout: APX keeps its data in <user folder>/.apx/v2.
  const home = path.join(dir.path, ".apx", "v2");
  fs.mkdirSync(home, { recursive: true });
  const env = await startCore({ llm: scriptedLlm(() => say("ok")), home });
  try {
    write(path.join(dir.path, "AGENTS.md"), "# Someone's home folder\n");
    write(path.join(dir.path, ".apc", "agents", "ana.md"), "---\nname: Ana\n---\n");
    const refused = (err: unknown) =>
      err instanceof Error && /holds the folder where APX keeps its own data/.test(err.message);
    await assert.rejects(env.client.call("projects.register", { path: dir.path }), refused);
    await assert.rejects(env.client.call("projects.register", { path: dir.path, init: true }), refused);
    await assert.rejects(env.client.call("projects.create", { name: "Home", path: dir.path }), refused);
    assert.ok(fs.existsSync(path.join(dir.path, ".apc", "agents", "ana.md")), "its .apc/ is not moved into APX's home");
    assert.ok(!fs.existsSync(path.join(dir.path, ".apx", "project.json")), "nothing is written into APX's folder");
    assert.ok(!fs.existsSync(path.join(dir.path, ".apx", "agents")));
    assert.ok(!(await env.client.call("projects.list", {})).projects.some((p) => p.path === dir.path));
  } finally {
    await env.core.close();
  }
});

test("two versions of an agent: told once per state, and the owner's pick stays with a copy of the other", async () => {
  await using dir = tempDir("apx-move-split-");
  const root = dir.path;
  project(root, ".apx");
  const first = await startCore({ llm: scriptedLlm(() => say("ok")), projectWatchTimers: manualTimers() });
  try {
    project(root, ".apc");
    const old = path.join(root, ".apc", "agents", "arch.md");
    const other = path.join(root, ".apc", "agents", "ceo.md");
    fs.writeFileSync(old, "---\nname: Arch from before\n---\n\nOlder words.\n");
    fs.writeFileSync(other, "---\nname: Ceo from before\n---\n\nOther words.\n");
    write(path.join(root, ".apc", "skills", "only-here", "SKILL.md"), "---\nname: only-here\n---\n");
    fs.utimesSync(old, new Date("2026-01-01T10:00:00Z"), new Date("2026-01-01T10:00:00Z"));
    const { client } = first;
    const r = await client.call("projects.register", { path: root });
    const id = r.project.id;
    const told = await notices(client, id);
    assert.equal(told.length, 1);
    assert.match(told[0]?.body ?? "", /agents\/arch\.md, agents\/ceo\.md|agents\\arch\.md/);
    await client.call("notifications.read", { ids: told.map((n) => n.id) });
    await client.call("projects.register", { path: root });
    assert.equal((await notices(client, id)).length, 1, "read and unchanged: not told again");
    fs.writeFileSync(old, "---\nname: Arch from before\n---\n\nOlder words, edited.\n");
    fs.utimesSync(old, new Date("2026-01-01T10:00:00Z"), new Date("2026-01-01T10:00:00Z"));
    await client.call("projects.register", { path: root });
    assert.equal((await notices(client, id)).filter((n) => !n.read_at).length, 1, "something changed: told");

    const { files } = await client.call("projects.folder_versions", { project: id });
    assert.deepEqual(files.map((f) => path.basename(f.path)).sort(), ["arch.md", "ceo.md"]);
    const arch = files.find((f) => f.path.endsWith("arch.md"));
    const ceo = files.find((f) => f.path.endsWith("ceo.md"));
    assert.ok(arch && ceo);
    assert.equal(arch.apc.at, "2026-01-01T10:00:00.000Z");
    assert.ok(arch.apx.at > arch.apc.at);
    await assert.rejects(
      client.call("projects.keep_versions", { project: id, files: [{ path: arch.path, keep: "apx" }] }),
      /pick again.*ceo/,
    );
    assert.ok(fs.existsSync(old), "nothing changed without every pick");

    const before = fs.readFileSync(path.join(root, ".apx", ceo.path), "utf8");
    const done = await client.call("projects.keep_versions", {
      project: id,
      files: [
        { path: arch.path, keep: "apx" },
        { path: ceo.path, keep: "apc" },
      ],
    });
    assert.equal(done.project.legacy_folder, undefined);
    assert.ok(!fs.existsSync(path.join(root, ".apc")));
    assert.match(fs.readFileSync(path.join(root, ".apx", arch.path), "utf8"), /Keep it simple/);
    assert.match(fs.readFileSync(path.join(root, ".apx", ceo.path), "utf8"), /Other words/);
    assert.ok(fs.existsSync(path.join(root, ".apx", "skills", "only-here", "SKILL.md")), "the rest moved too");
    assert.match(fs.readFileSync(path.join(done.saved_in, ".apc", arch.path), "utf8"), /Older words, edited/);
    assert.equal(fs.readFileSync(path.join(done.saved_in, ".apx", ceo.path), "utf8"), before);
    assert.equal((await notices(client, id)).filter((n) => !n.read_at).length, 0);
  } finally {
    await first.core.close();
    await first.cleanup();
  }
});

test("a version behind a link is never changed through it: the link itself is what is picked over", async () => {
  await using dir = tempDir("apx-move-link-");
  await using outside = tempDir("apx-move-out-");
  const root = dir.path;
  const backup = path.join(outside.path, "backup");
  project(root, ".apc");
  write(path.join(outside.path, "arch.md"), "someone else's file");
  fs.mkdirSync(path.join(root, ".apx"));
  fs.symlinkSync(outside.path, path.join(root, ".apx", "agents"));
  const files = folderVersions(root).map((f) => ({ path: f.path, keep: "apc" as const }));
  assert.deepEqual(
    files.map((f) => f.path),
    ["agents"],
  );
  assert.equal(keepVersions(root, files, backup).done, true);
  assert.equal(fs.readFileSync(path.join(outside.path, "arch.md"), "utf8"), "someone else's file");
  assert.equal(fs.readlinkSync(path.join(backup, ".apx", "agents")), outside.path);
  assert.match(fs.readFileSync(path.join(root, ".apx", "agents", "arch.md"), "utf8"), /Keep it simple/);
});

test("a file where the other version has a folder is picked like any other, and no agent goes missing", async () => {
  for (const keep of ["apc", "apx"] as const) {
    await using dir = tempDir("apx-move-mixed-");
    await using kept = tempDir("apx-move-kept-");
    const root = dir.path;
    project(root, ".apx");
    project(root, ".apc");
    write(path.join(root, ".apc", "agents", "arch.md"), "---\nname: Arch from before\n---\n");
    write(path.join(root, ".apx", "skills", "x"), "a file");
    write(path.join(root, ".apc", "skills", "x", "SKILL.md"), "a folder");
    write(path.join(root, ".apx", "skills", "y", "SKILL.md"), "a folder");
    write(path.join(root, ".apc", "skills", "y"), "a file");
    const files = folderVersions(root).map((f) => ({ path: f.path, keep }));
    assert.deepEqual(files.map((f) => f.path.split(path.sep).join("/")).sort(), [
      "agents/arch.md",
      "skills/x",
      "skills/y",
    ]);
    assert.equal(keepVersions(root, files, kept.path).done, true);
    const now = (...p: string[]) => path.join(root, ".apx", ...p);
    assert.match(fs.readFileSync(now("agents", "arch.md"), "utf8"), keep === "apc" ? /from before/ : /Keep it simple/);
    assert.equal(fs.lstatSync(now("skills", "x")).isDirectory(), keep === "apc");
    assert.equal(fs.lstatSync(now("skills", "y")).isDirectory(), keep === "apx");
    assert.ok(!fs.existsSync(path.join(root, ".apc")));
    assert.deepEqual(
      fs.readdirSync(root).filter((f) => f.includes(".moving-")),
      [],
    );
    const other = keep === "apc" ? ".apx" : ".apc";
    assert.ok(fs.existsSync(path.join(kept.path, other, "agents", "arch.md")));
  }
});

test("a pick that cannot be saved leaves every version where it was", async () => {
  await using dir = tempDir("apx-move-stop-");
  const root = dir.path;
  project(root, ".apx");
  project(root, ".apc");
  write(path.join(root, ".apc", "agents", "arch.md"), "from before");
  write(path.join(root, "blocked"), "a file where the copies would go");
  const picks = folderVersions(root).map((f) => ({ path: f.path, keep: "apc" as const }));
  assert.throws(() => keepVersions(root, picks, path.join(root, "blocked")));
  assert.match(fs.readFileSync(path.join(root, ".apx", "agents", "arch.md"), "utf8"), /Keep it simple/);
  assert.equal(fs.readFileSync(path.join(root, ".apc", "agents", "arch.md"), "utf8"), "from before");
});

test("the same dangling link in both folders is no obstacle to the move", async () => {
  await using dir = tempDir("apx-move-dangling-");
  const root = dir.path;
  for (const d of [".apx", ".apc"]) {
    project(root, d);
    fs.symlinkSync("nowhere", path.join(root, d, "gone"));
  }
  assert.equal(moveLegacyFolder(root).done, true);
  assert.ok(!fs.existsSync(path.join(root, ".apc")));
});

test("the owner fixing the folder by hand takes the notice away", async () => {
  await using dir = tempDir("apx-move-hand-");
  const root = dir.path;
  const env = await startCore({ llm: scriptedLlm(() => say("ok")), projectWatchTimers: manualTimers() });
  try {
    project(root, ".apx");
    project(root, ".apc");
    write(path.join(root, ".apc", "agents", "arch.md"), "from before");
    const { project: p } = await env.client.call("projects.register", { path: root });
    const unread = async () => (await notices(env.client, p.id)).filter((n) => !n.read_at).length;
    assert.equal(await unread(), 1);
    await removeDir(path.join(root, ".apc"));
    await env.client.call("projects.register", { path: root });
    assert.equal(await unread(), 0);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
