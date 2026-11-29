import assert from "node:assert/strict";
import { ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, stopped, tempDir, waitFor } from "../testkit/platform.ts";
import { saveLocalAttachment } from "./attachment-files.ts";
import { fileMetadata } from "./file-metadata.ts";
import { type FileReaderOptions, type ReaderRequest, readFileIsolated, withFileReader } from "./file-reader.ts";

function controlled() {
  const timers = manualTimers();
  const children: ChildProcess[] = [];
  const options: FileReaderOptions = {
    timers,
    start: () => {
      const child = spawn(
        process.execPath,
        [
          "--import",
          new URL("./stalled-file.test-support.mjs", import.meta.url).href,
          fileURLToPath(new URL("./file-reader-child.ts", import.meta.url)),
        ],
        { stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced" },
      );
      children.push(child);
      return child;
    },
  };
  return {
    options,
    timers,
    children,
    async close() {
      for (const child of children) child.kill("SIGKILL");
      await Promise.all(children.map((child) => stopped(child)));
    },
  };
}

test("unreaped readers retain admission slots after timeout, then release them on close", async () => {
  const timers = manualTimers();
  const children: ChildProcess[] = [];
  const options: FileReaderOptions = {
    timers,
    start: () => {
      const child = new ChildProcess();
      child.send = () => true;
      child.kill = () => true;
      children.push(child);
      return child;
    },
  };
  const errors = Array.from({ length: 4 }, () =>
    assert.rejects(
      withFileReader((reader) => reader.read({ file: "unused", maxBytes: 100 }), undefined, options),
      /timed out/,
    ),
  );
  try {
    await assert.rejects(
      withFileReader(async () => "unreachable", undefined, options),
      /busy/,
    );
    timers.tick(8_000);
    await Promise.all(errors);
    await assert.rejects(
      withFileReader(async () => "unreachable", undefined, options),
      /busy/,
    );
    for (const child of children) child.emit("close", null, "SIGKILL");
    children.length = 0;
    assert.equal(await withFileReader(async () => "available", undefined, options), "available");
    assert.equal(timers.pending(), 0);
  } finally {
    for (const child of children) child.emit("close", null, "SIGKILL");
  }
});

test("isolated snapshots preserve bytes and reject oversized, directory, link and FIFO inputs", async () => {
  const dir = tempDir("apx-file-reader-");
  try {
    const file = path.join(dir.path, "file.txt");
    fs.writeFileSync(file, "hello\n");
    assert.equal((await readFileIsolated({ file, maxBytes: 100 })).toString(), "hello\n");
    await assert.rejects(readFileIsolated({ file, maxBytes: 2 }), /over/);
    await assert.rejects(readFileIsolated({ file: dir.path, maxBytes: 100 }), /regular file|EISDIR/);
    if (process.platform !== "win32") {
      const link = path.join(dir.path, "link.txt");
      fs.symlinkSync(file, link);
      await assert.rejects(readFileIsolated({ file: link, maxBytes: 100 }), /refusing to read a symbolic link/);
      assert.equal((await readFileIsolated({ file: link, maxBytes: 100, followLinks: true })).toString(), "hello\n");
      const fifo = path.join(dir.path, "pipe");
      const made = spawnSync("mkfifo", [fifo]);
      assert.equal(made.status, 0, made.stderr?.toString());
      await assert.rejects(readFileIsolated({ file: fifo, maxBytes: 100 }), /regular file/);
    }
  } finally {
    await dir.remove();
  }
});

test("a descriptor stays bound to the authorized destination across IPC and rejects replacements", async () => {
  const dir = tempDir("apx-pinned-read-");
  try {
    const file = path.join(dir.path, "safe.txt");
    fs.writeFileSync(file, "allowed");
    await withFileReader(async (reader) => {
      const decision = await reader.metadata({
        op: "judge",
        roots: [{ dir: dir.path, write: true, scratch: false }],
        file,
        from: dir.path,
        options: { bind: true },
      });
      assert.ok(decision && typeof decision === "object" && "binding" in decision && decision.binding);
      const replacement = path.join(dir.path, "replacement.txt");
      fs.writeFileSync(replacement, "private");
      fs.renameSync(replacement, file);
      await assert.rejects(
        reader.read({ file, maxBytes: 100, followLinks: true, binding: decision.binding }),
        /changed after authorization/,
      );
    });
    if (process.platform !== "win32") {
      const alias = path.join(dir.path, "alias.txt");
      const other = path.join(dir.path, "other.txt");
      fs.writeFileSync(other, "private target");
      fs.symlinkSync(file, alias);
      await withFileReader(async (reader) => {
        const decision = await reader.metadata({
          op: "judge",
          roots: [{ dir: dir.path, write: true, scratch: false }],
          file: alias,
          from: dir.path,
          options: { bind: true },
        });
        assert.ok(decision && typeof decision === "object" && "binding" in decision && decision.binding);
        fs.unlinkSync(alias);
        fs.symlinkSync(other, alias);
        await assert.rejects(
          reader.read({ file: alias, maxBytes: 100, followLinks: true, binding: decision.binding }),
          /resolution changed after authorization/,
        );
      });
    }
    await assert.rejects(
      withFileReader((reader) => reader.metadata({ op: "names", path: "x".repeat(1024 * 1024) })),
      /policy is over/,
    );
  } finally {
    await dir.remove();
  }
});

test("local attachment snapshots keep containment, git and document validation", async () => {
  const dir = tempDir("apx-attachment-reader-");
  try {
    const base = path.join(dir.path, "work");
    fs.mkdirSync(base);
    fs.writeFileSync(path.join(dir.path, "outside.txt"), "private");
    fs.mkdirSync(path.join(base, ".git"));
    fs.writeFileSync(path.join(base, ".git", "config"), "private");
    fs.writeFileSync(path.join(base, "binary.md"), Buffer.from([0, 255]));
    fs.writeFileSync(path.join(base, "bad.md"), Buffer.from([255]));
    await assert.rejects(readFileIsolated({ file: "../outside.txt", base, maxBytes: 100 }), /outside/);
    await assert.rejects(readFileIsolated({ file: ".git/config", base, maxBytes: 100 }), /\.git/);
    await assert.rejects(readFileIsolated({ file: "binary.md", base, maxBytes: 100, document: true }), /text/);
    await assert.rejects(readFileIsolated({ file: "bad.md", base, maxBytes: 100, document: true }), /UTF-8/);
  } finally {
    await dir.remove();
  }
});

test("attachment snapshots revalidate before persisting any media", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  try {
    const file = path.join(env.home, "snapshot.txt");
    fs.writeFileSync(file, "snapshot");
    let checked = false;
    await assert.rejects(
      saveLocalAttachment(env.home, env.core.store, env.home, "home", file, false, () => {
        checked = true;
        throw new Error("permission revoked");
      }),
      /permission revoked/,
    );
    assert.equal(checked, true);
    assert.deepEqual(env.core.store.media.named("home", "snapshot.txt"), []);
    assert.equal(fs.existsSync(path.join(env.home, "media", "uploads")), false);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("deadline and cancellation cut stuck reads without releasing an unreaped reader slot", async () => {
  const dir = tempDir("apx-stuck-read-");
  const control = controlled();
  try {
    const file = path.join(dir.path, "file.stall-read");
    fs.writeFileSync(file, "text");
    const abort = new AbortController();
    const first = withFileReader((reader) => reader.read({ file, maxBytes: 100 }), abort.signal, control.options);
    const firstError = assert.rejects(first, /cancelled/);
    await waitFor(() => fs.existsSync(`${file}.waiting`), "reader entered the blocking open");
    abort.abort();
    await firstError;
    assert.ok(control.children[0]);
    await stopped(control.children[0]);
    fs.unlinkSync(`${file}.waiting`);
    const timed = withFileReader((reader) => reader.read({ file, maxBytes: 100 }), undefined, control.options);
    const timeout = assert.rejects(timed, /timed out/);
    await waitFor(() => fs.existsSync(`${file}.waiting`), "second reader entered the blocking open");
    control.timers.tick(8_000);
    await timeout;
    assert.ok(control.children[1]);
    await stopped(control.children[1]);
    assert.equal(control.timers.pending(), 0);
    assert.equal(
      (await readFileIsolated({ file: path.join(dir.path, "file.stall-read"), maxBytes: 100 })).toString(),
      "text",
    );
  } finally {
    await control.close();
    await dir.remove();
  }
});

test("file_read refuses Git metadata, including aliases when links are available", async () => {
  const source = process.platform === "win32" ? ".git/config" : "alias.txt";
  const env = await startCore({
    llm: scriptedLlm((req, { afterTool }) =>
      afterTool ? say(String(req.messages.at(-1)?.content)) : callTool("read", "file_read", { path: source }),
    ),
  });
  try {
    const base = path.join(env.home, "work");
    fs.mkdirSync(path.join(base, ".git"), { recursive: true });
    fs.writeFileSync(path.join(base, ".git", "config"), "private repository configuration");
    if (process.platform !== "win32") fs.symlinkSync(path.join(".git", "config"), path.join(base, "alias.txt"));
    const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: thread.id, text: "read" });
    const result = JSON.stringify((await env.settle(thread.id)).messages);
    assert.match(result, /git folder is off limits/);
    assert.doesNotMatch(result, /private repository configuration/);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("file_read discards a snapshot if its folder scope changes while the child is reading", async () => {
  const timers = manualTimers();
  const children: ChildProcess[] = [];
  let release: (() => void) | undefined;
  const options: FileReaderOptions = {
    timers,
    start: () => {
      const child = new ChildProcess();
      children.push(child);
      child.send = (message) => {
        const request = message as ReaderRequest;
        if ("metadata" in request)
          queueMicrotask(() => child.emit("message", { result: fileMetadata(request.metadata) }));
        else release = () => child.emit("message", { result: Buffer.from("private snapshot") });
        return true;
      };
      let closed = false;
      child.kill = () => {
        if (!closed) {
          closed = true;
          queueMicrotask(() => child.emit("close", null, "SIGKILL"));
        }
        return true;
      };
      return child;
    },
  };
  const env = await startCore({
    llm: scriptedLlm((req, { afterTool }) =>
      afterTool ? say(String(req.messages.at(-1)?.content)) : callTool("read", "file_read", { path: "safe.txt" }),
    ),
    fileReader: options,
  });
  try {
    fs.mkdirSync(path.join(env.home, "work"), { recursive: true });
    fs.writeFileSync(path.join(env.home, "work", "safe.txt"), "private snapshot");
    const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: thread.id, text: "read" });
    await waitFor(() => !!release, "child reached the content read");
    env.core.store.threads.workIn(thread.id, { cwd: env.home, write: "read-only" });
    assert.ok(release);
    release();
    const result = JSON.stringify((await env.settle(thread.id)).messages);
    assert.match(result, /folder permissions changed/);
    assert.doesNotMatch(result, /private snapshot/);
    assert.equal(timers.pending(), 0);
  } finally {
    for (const child of children) child.kill();
    await env.core.close();
    await env.cleanup();
  }
});

for (const suffix of ["stall-read", "stall-stat", "stall-outside"]) {
  test(`file_read settles with timeout while HTTP, protocol and CLI respond during a blocked ${suffix}`, async () => {
    const control = controlled();
    const args =
      suffix === "stall-outside" ? { path: "file.txt", cwd: "directory.stall-stat" } : { path: `file.${suffix}` };
    const env = await startCore({
      llm: scriptedLlm((req, { afterTool }) =>
        afterTool ? say(String(req.messages.at(-1)?.content)) : callTool("read", "file_read", args),
      ),
      fileReader: control.options,
    });
    try {
      const file = path.join(env.home, "work", args.cwd ?? args.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (args.cwd) {
        fs.mkdirSync(file);
        fs.writeFileSync(path.join(file, args.path), "text");
      } else fs.writeFileSync(file, "text");
      const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
      await env.client.call("threads.send", { thread: thread.id, text: "read" });
      await waitFor(() => fs.existsSync(`${file}.waiting`), "core reader entered a stalled filesystem operation");
      const health = await fetch(`${env.core.url}/health`);
      assert.equal(health.status, 200);
      assert.ok((await env.client.call("threads.get", { thread: thread.id })).thread);
      const cli = spawn(
        process.execPath,
        [fileURLToPath(new URL("../../../terminal/src/main.ts", import.meta.url)), "status", "--json"],
        {
          env: { ...process.env, APX_HOME: env.home, APX_URL: env.core.url },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let output = "";
      cli.stdout.on("data", (data: Buffer) => {
        output += data.toString();
      });
      await stopped(cli);
      assert.equal(cli.exitCode, 0, output);
      const cliHealth = JSON.parse(output) as { code_sha: string };
      const rpcHealth = await env.client.call("system.health", {});
      assert.equal(cliHealth.code_sha, rpcHealth.code_sha);
      assert.match(cliHealth.code_sha, /^[a-f0-9]{7,40}$/);
      control.timers.tick(8_000);
      const { messages, runs } = await env.settle(thread.id);
      assert.equal(runs[0]?.state, "completed");
      assert.match(JSON.stringify(messages), /file read timed out/);
      assert.ok(
        messages.some((message) => message.parts.some((part) => part.type === "tool" && part.status === "error")),
      );
      assert.equal((await fetch(`${env.core.url}/health`)).status, 200);
    } finally {
      await control.close();
      await env.core.close();
      await env.cleanup();
    }
  });
}
