import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "./testkit.ts";

for (const answer of ["SKIP", "**SKIP**", "`skip`.", ""]) {
  test(`a mail check answering ${answer} leaves Home unchanged, with its run and model history intact`, async () => {
    const env = await startCore({ llm: scriptedLlm(() => say(answer)) });
    try {
      const before = env.core.store.threads.get("home");
      const admitted = env.core.engine.admit({
        thread_id: "home",
        agent_id: "superagent",
        trigger: "system",
        origin: { kind: "mail", count: 1 },
        text: "A receipt arrived.",
      });
      await env.settle("home");
      const shown = await env.client.call("threads.get", { thread: "home" });
      assert.equal(shown.messages.length, 0, "no quiet chip or empty turn is projected to an operator");
      assert.equal(shown.thread.preview, before?.preview, "quiet mail does not replace the last real answer");
      assert.equal(shown.thread.unread, before?.unread, "quiet mail adds no unread item");
      assert.equal(env.core.store.runs.get(admitted.id)?.state, "completed");
      if (answer)
        assert.ok(
          JSON.stringify(env.core.store.modelLog.forRun(admitted.id)).includes(answer),
          "raw model answer is kept",
        );
      const raw = env.core.store.messages.list("home", 100)[0];
      assert.ok(raw);
      env.core.store.messages.update({
        ...raw,
        parts: [
          { type: "skills", engine: "", loaded: ["brief"], strong: [], hinted: [], scored: [] },
          { type: "text", text: answer },
        ],
      });
      for (const trim of [false, true]) {
        const historical: Awaited<ReturnType<typeof env.client.call<"threads.get">>> = await env.client.call(
          "threads.get",
          { thread: "home", trim, before: raw.seq + 1 },
        );
        assert.equal(historical.messages.length, 0, "stored quiet turns are suppressed on older and trimmed pages too");
      }
      assert.equal(env.core.store.messages.get(raw.id)?.parts.length, 2, "historical parts remain stored");
      assert.ok(env.core.store.messages.list("home", 100).length, "the display record is not deleted");
    } finally {
      await env.core.close();
      await env.cleanup();
    }
  });
}

test("mail text cannot select an explicit skill but an owner's request still can", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("SKIP")) });
  try {
    const dir = path.join(env.home, "skills", "brief");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "SKILL.md"),
      "---\nname: brief\ndescription: Writes briefs.\n---\nWrite a brief.\n",
    );
    env.core.engine.admit({
      thread_id: "home",
      agent_id: "superagent",
      trigger: "system",
      origin: { kind: "mail", count: 1 },
      text: "/brief An automatic notification.",
    });
    await env.settle("home");
    assert.equal(
      env.core.store.messages.list("home", 100).some((m) => m.parts.some((p) => p.type === "skills")),
      false,
    );
    const owner = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Brief" });
    await env.client.call("threads.send", { thread: owner.id, text: "/brief Write a summary." });
    const shown = await env.settle(owner.id);
    assert.ok(shown.messages.some((m) => m.parts.some((p) => p.type === "skills" && p.loaded.includes("brief"))));
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a mail check needing the owner remains visible and unread", async () => {
  const answer = "Acme needs the signed quote before tomorrow. I suggest reviewing it today.";
  const env = await startCore({ llm: scriptedLlm(() => say(answer)) });
  try {
    env.core.engine.admit({
      thread_id: "home",
      agent_id: "superagent",
      trigger: "system",
      origin: { kind: "mail", count: 1 },
      text: "A client is waiting for a signature.",
    });
    await env.settle("home");
    const shown = await env.client.call("threads.get", { thread: "home" });
    assert.ok(shown.messages.some((m) => m.parts.some((p) => p.type === "text" && p.text === answer)));
    assert.equal(shown.thread.unread, 1);
    const raw = env.core.store.messages.list("home", 100)[0];
    assert.ok(raw);
    const tool = {
      type: "tool" as const,
      call_id: "read",
      tool: "file_read",
      title: "Read a file",
      status: "ok" as const,
      detail: "Complete detail",
    };
    const cwd = path.join(env.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, "Report.md"), "Current document");
    env.core.store.messages.update({
      ...raw,
      parts: [
        { type: "skills", engine: "", loaded: ["brief"], strong: [], hinted: [], scored: [] },
        tool,
        { type: "changes", cwd, edits: true, files: [{ path: "Report.md", status: "M", diff: "+Current document" }] },
        { type: "text", text: answer },
      ],
    });
    const historical = await env.client.call("threads.get", { thread: "home", trim: true });
    assert.equal(historical.messages[0]?.parts[0]?.type, "tool");
    const full = await env.client.call("threads.part", { thread: "home", message: raw.id, index: 0 });
    assert.deepEqual(full.part, tool, "lazy details use the projected index, not the old skill's slot");
    const diff = await env.client.call("files.diff", { thread: "home", message: raw.id, part: 1, path: "Report.md" });
    assert.equal(diff.diff, "+Current document");
    const file = await env.client.call("files.read", {
      thread: "home",
      recorded: { message: raw.id, part: 1 },
      path: "Report.md",
    });
    assert.equal(file.text, "Current document");
    await assert.rejects(
      env.client.call("files.diff", { thread: "home", message: raw.id, part: 0, path: "Report.md" }),
      /not found/,
    );
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
