import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { scratchDir } from "../tools/folders.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

async function fixture(scratch = false) {
  const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  const stored = env.core.store.threads.get(thread.id);
  assert.ok(stored);
  const cwd = scratch ? scratchDir(env.core.store, env.home, stored) : path.join(env.home, "work");
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, "Report.md"), "# Current document");
  const message = env.core.store.messages.add({
    thread_id: thread.id,
    author: { kind: "agent", id: "superagent" },
    parts: [
      {
        type: "changes",
        cwd,
        scratch,
        files: [
          { path: "Report.md", status: "M" },
          { path: "Gone.md", status: "MD" },
        ],
      },
    ],
  });
  return {
    cwd,
    thread,
    message,
    params: { thread: thread.id, scratch, path: "Report.md", recorded: { message: message.id, part: 0 } },
  };
}

test("recorded document reads require the stored agent message, part, path and folder kind", async () => {
  const { params, cwd, thread } = await fixture();
  assert.equal((await env.client.call("files.read", params)).text, "# Current document");
  const other = await fixture();
  for (const p of [
    { ...params, thread: other.thread.id },
    { ...params, recorded: { ...params.recorded, part: 1 } },
    { ...params, path: "Unrecorded.md" },
    { ...params, path: "Gone.md" },
    { ...params, scratch: true },
    { ...params, base: true as const },
  ])
    await assert.rejects(env.client.call("files.read", p), /recorded file/);
  const user = env.core.store.messages.add({
    thread_id: thread.id,
    author: { kind: "user" },
    parts: [{ type: "changes", cwd, files: [{ path: "Report.md", status: "M" }] }],
  });
  await assert.rejects(
    env.client.call("files.read", { ...params, recorded: { message: user.id, part: 0 } }),
    /recorded file/,
  );
});

test("a moved project root never substitutes a same-named document for an old row", async () => {
  const { params, thread } = await fixture();
  const replacement = path.join(env.home, "replacement");
  fs.mkdirSync(replacement, { recursive: true });
  fs.writeFileSync(path.join(replacement, "AGENTS.md"), "# Acme\n");
  fs.writeFileSync(path.join(replacement, "Report.md"), "Different private document");
  const project = (await env.client.call("projects.register", { path: replacement })).project;
  env.core.store.threads.moveTo(thread.id, project.id);
  assert.equal(
    (await env.client.call("files.read", { thread: thread.id, path: "Report.md" })).text,
    "Different private document",
  );
  await assert.rejects(env.client.call("files.read", params), /recorded file.*current folder/);
});

test("scratch rows read only their recorded temporary folder", async () => {
  const { params, cwd } = await fixture(true);
  assert.equal((await env.client.call("files.read", params)).text, "# Current document");
  await assert.rejects(env.client.call("files.read", { ...params, scratch: false }), /recorded file/);
  fs.writeFileSync(path.join(cwd, "Report.md"), Buffer.from([0, 65]));
  assert.equal((await env.client.call("files.read", params)).binary, true);
});

test("a historical folder replaced by an alias cannot authorize a different current root", async () => {
  const { params, thread, cwd } = await fixture();
  const original = `${cwd}-saved`;
  const replacement = path.join(env.home, "alias-replacement");
  fs.mkdirSync(replacement, { recursive: true });
  fs.writeFileSync(path.join(replacement, "AGENTS.md"), "# Acme\n");
  fs.writeFileSync(path.join(replacement, "Report.md"), "Different document through alias");
  const project = (await env.client.call("projects.register", { path: replacement })).project;
  fs.renameSync(cwd, original);
  try {
    fs.symlinkSync(replacement, cwd, process.platform === "win32" ? "junction" : "dir");
    env.core.store.threads.moveTo(thread.id, project.id);
    assert.equal(
      (await env.client.call("files.read", { thread: thread.id, path: "Report.md" })).text,
      "Different document through alias",
    );
    await assert.rejects(env.client.call("files.read", params), /recorded file.*current folder/);
  } finally {
    if (fs.existsSync(cwd)) fs.unlinkSync(cwd);
    fs.renameSync(original, cwd);
  }
});
