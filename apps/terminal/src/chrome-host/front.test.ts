import assert from "node:assert/strict";
import { test } from "node:test";
import { browserToFront } from "./front.ts";

const ran = (comm: string) => {
  const calls: string[][] = [];
  return {
    calls,
    run: async (file: string, args: string[]) => {
      calls.push([file, ...args]);
      return file.endsWith("ps") ? `${comm}\n` : "";
    },
  };
};

test("on a Mac the browser that started the host is opened, whichever it is", async () => {
  const chrome = ran("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  await browserToFront(954, "darwin", chrome.run);
  assert.deepEqual(chrome.calls, [
    ["/bin/ps", "-o", "comm=", "-p", "954"],
    ["/usr/bin/open", "-a", "/Applications/Google Chrome.app"],
  ]);
});

test("nothing is opened when the parent is no application, nor on another system", async () => {
  const shell = ran("/bin/zsh");
  await browserToFront(12, "darwin", shell.run);
  assert.equal(shell.calls.length, 1);
  const linux = ran("/opt/google/chrome/chrome");
  await browserToFront(12, "linux", linux.run);
  assert.deepEqual(linux.calls, []);
});
