import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../../../core/src/testkit/platform.ts";
import { writeDiagnosticCapture } from "./diagnostic-capture.ts";

test("a diagnostic snapshot without a tab retires its previous tab image", async () => {
  await using dir = tempDir("apx-capture-");
  writeDiagnosticCapture(dir.path, Buffer.from("panel one"), Buffer.from("tab one"), { tab: "first" }, 1);
  assert.equal(fs.readFileSync(path.join(dir.path, "tab.png"), "utf8"), "tab one");
  writeDiagnosticCapture(dir.path, Buffer.from("panel two"), undefined, null, 2);
  assert.equal(fs.existsSync(path.join(dir.path, "tab.png")), false);
  assert.equal(fs.readFileSync(path.join(dir.path, "panel.png"), "utf8"), "panel two");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir.path, "slot.json"), "utf8")), {
    slot: null,
    at: 2,
    tabCaptured: false,
  });
  writeDiagnosticCapture(dir.path, Buffer.from("panel three"), Buffer.from("tab three"), {}, 3);
  assert.equal(fs.readFileSync(path.join(dir.path, "tab.png"), "utf8"), "tab three");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir.path, "slot.json"), "utf8")).tabCaptured, true);
});
