import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

/** The parts of Node's fetch client loaded by a script, in a process of its own: the test runner's are not the core's. */
function fetchClientAfter(script: string): string[] {
  const code = `${script}
    console.log(JSON.stringify(process.moduleLoadList.filter((m) => m.includes("undici"))));
    process.exit(0);`;
  const out = execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", code], {
    encoding: "utf8",
  });
  return JSON.parse(out.trim().split("\n").at(-1) ?? "");
}
const from = (file: string) => JSON.stringify(new URL(file, import.meta.url).href);

// An idle core never uses it, and it stays resident once loaded. See HISTORY.md#esm-node-http.
test("loading the core does not load Node's fetch client", () => {
  assert.deepEqual(fetchClientAfter(`await import(${from("./server.ts")});`), []);
});

test("looking for model apps on this computer, which every idle core does, does not load it either", () => {
  assert.deepEqual(
    fetchClientAfter(`const { localModelIds } = await import(${from("./providers/local-models.ts")});
    const { createServer } = process.getBuiltinModule("node:http");
    const app = createServer((_, res) => res.end('{"data":[{"id":"one"}]}')).listen(0, "127.0.0.1");
    await new Promise((r) => app.once("listening", r));
    const ids = await localModelIds("http://127.0.0.1:" + app.address().port + "/v1");
    if (ids[0] !== "one") throw new Error("not listed");`),
    [],
  );
});
