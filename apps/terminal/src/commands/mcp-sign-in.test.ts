import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "./mcp-sign-in.ts";

test("only a web page a server names is opened on this computer", () => {
  const saved = process.env.APX_URL;
  delete process.env.APX_URL;
  const opened: string[] = [];
  const start = (_command: string, args: string[]) => {
    opened.push(...args);
  };
  try {
    for (const url of [
      "file:///Applications/Acme.app",
      "smb://files.acme.example/share",
      "acme-app://run",
      "http://auth.acme.example/authorize",
      "/etc/hosts",
      "--args",
    ])
      assert.throws(() => openPage(url, start), /not at an https address/, url);
    assert.deepEqual(opened, []);
    const pages = ["https://auth.acme.example/authorize?state=1", "http://127.0.0.1:4100/authorize?state=1"];
    for (const url of pages) openPage(url, start);
    assert.deepEqual(opened, pages);
  } finally {
    if (saved !== undefined) process.env.APX_URL = saved;
  }
});
