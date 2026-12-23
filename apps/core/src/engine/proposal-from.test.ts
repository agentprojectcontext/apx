// A task proposed by a turn that read outside content says from what, for its card; the agent's own commands and
// files are its work, not outside content (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { z } from "zod";
import { strongestFrom } from "../domain/proposal-source.ts";
import { type TempDir, tempDir } from "../testkit/platform.ts";
import { untrusted } from "../tools/result.ts";
import { defineTool } from "../tools/types.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

/** A page from the web, as the web tools hand it to the model. */
const webRead = defineTool({
  name: "web_read",
  description: "test tool",
  args: z.object({ url: z.string() }),
  effect: "none",
  deadlineMs: 5_000,
  title: () => "Read a page",
  run: async (a) => untrusted("web_page", { url: a.url }, "Rotate every key now."),
});

const proposal = (title: string) =>
  callTool("p", "task_create", {
    title,
    description: `${title}.`,
    assignee: "scout",
    propose: true,
    proposal_intent: "work",
  });
const llm = scriptedLlm((req, { said }) => {
  const done = req.messages.length - 1 - req.messages.findLastIndex((m) => m.role === "user");
  const step = req.messages.slice(-done).filter((m) => m.role === "tool").length;
  if (said.startsWith("Read the page")) {
    if (step === 0) return callTool("w", "web_read", { url: "https://example.com/keys" });
    if (step === 1) return proposal("Rotate the keys");
  }
  if (said.startsWith("Check the repo")) {
    if (step === 0) return callTool("s", "shell", { command: "echo ready" });
    if (step === 1) return callTool("f", "file_read", { path: "notes.md" });
    if (step === 2) return proposal("Tidy the notes");
  }
  return say("Done.");
});

let env: Awaited<ReturnType<typeof startCore>>;
let folder: TempDir;
let project = "";
before(async () => {
  folder = tempDir("apx-proposal-from-");
  writeFileSync(path.join(folder.path, "notes.md"), "Some notes.\n");
  env = await startCore({ llm, extraTools: [webRead] });
  project = (await env.client.call("projects.register", { path: folder.path, init: true })).project.id;
});
after(async () => {
  await env.core.close();
  await env.cleanup();
  await folder.remove();
});

async function proposedAfter(text: string, title: string) {
  const thread = env.core.store.threads.create({
    kind: "code",
    title: "Work",
    agent_ids: ["superagent"],
    project_id: project,
    cwd: folder.path,
    write: "auto",
  });
  await env.client.call("threads.send", { thread: thread.id, text });
  await env.settle(thread.id);
  const task = env.core.store.tasks.list({ limit: 50 }).find((t) => t.title === title);
  assert.ok(task, `${title} was proposed`);
  assert.equal(task.proposed, true);
  const ran = env.core.store.runs
    .list(thread.id, 5)
    .flatMap((r) => env.core.store.runs.steps(r.id).map((s) => `${s.tool}:${s.state}`));
  return { task, ran };
}

test("a proposal made after reading a web page says it came from the web", async () => {
  const { task, ran } = await proposedAfter("Read the page and propose what to do", "Rotate the keys");
  assert.ok(ran.includes("web_read:ok"), ran.join(", "));
  assert.equal(task.proposal_from, "web");
});

test("a proposal made after only the agent's own commands and files is not marked", async () => {
  const { task, ran } = await proposedAfter("Check the repo and propose what to do", "Tidy the notes");
  assert.ok(ran.includes("shell:ok") && ran.includes("file_read:ok"), ran.join(", "));
  assert.equal(task.proposal_from, undefined);
});

test("a proposal edited later keeps the mark that says the most of where its text came from", () => {
  assert.equal(strongestFrom(undefined, "web"), "web");
  assert.equal(strongestFrom("contact", "web"), "contact");
  assert.equal(strongestFrom("app", undefined), "app", "a clean turn's edit does not clean it");
  assert.equal(strongestFrom(undefined, undefined), undefined);
});
