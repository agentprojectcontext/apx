// Claude Code that does not start says what the owner can do, not the SDK's guess about the binary's libc.
// See HISTORY.md#claude-did-not-start
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { removeDir, tempDir } from "../testkit/platform.ts";
import { claudeHarness } from "./claude.ts";

const dir = tempDir("apx-claude-start-");
const repo = path.join(dir.path, "repo");
let project = "";
let claudePath = "";
let cwd = repo;
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({
    llm: scriptedLlm(() => say("native")),
    harnesses: {
      claude: claudeHarness({ claudePath: async () => claudePath, cwd: () => cwd, readImage: () => undefined }),
    },
  });
  fs.mkdirSync(repo);
  project = (await env.client.call("projects.register", { path: repo, init: true })).project.id;
});
after(async () => {
  await env.core.close();
  await env.cleanup();
  await dir.remove();
});

async function failure(): Promise<string> {
  const t = await env.client.call("threads.create", {
    kind: "code",
    agent_id: "superagent",
    project_id: project,
    engine: "claude",
  });
  await env.client.call("threads.send", { thread: t.id, text: "hello" });
  const { runs } = await env.settle(t.id);
  assert.equal(runs[0]?.state, "failed");
  return runs[0]?.error ?? "";
}

test("a Claude Code that is not where it was found says to run it in a terminal", async () => {
  claudePath = path.join(dir.path, "missing", "claude");
  const error = await failure();
  assert.match(error, /Claude Code did not start on this computer\. Open a terminal and run `claude`/);
  assert.doesNotMatch(error, /libc|pathToClaudeCodeExecutable/);
});

// A script's interpreter line is a POSIX launch.
if (process.platform !== "win32")
  test("a Claude Code whose interpreter is missing says the same, not that the binary does not match the system", async () => {
    claudePath = path.join(dir.path, "claude");
    fs.writeFileSync(claudePath, "#!/nonexistent/interpreter\n");
    fs.chmodSync(claudePath, 0o755);
    const error = await failure();
    assert.match(error, /Claude Code did not start on this computer/);
    assert.doesNotMatch(error, /libc/);
  });

test("a folder removed under the session says to choose another folder", async () => {
  const gone = tempDir("apx-claude-gone-");
  await removeDir(gone.path);
  cwd = gone.path;
  try {
    assert.match(await failure(), /working folder is not available/);
  } finally {
    cwd = repo;
  }
});
