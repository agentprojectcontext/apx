import assert from "node:assert/strict";
import { test } from "node:test";
import { pageDoc, readSurfaceMessage, SURFACE_CSP, surfaceDoc, surfaceResult } from "./surfaceDoc.ts";

test("a surface gets the strict CSP, the mode's colors and the bridge, wherever its HTML starts", () => {
  const bare = surfaceDoc("<p>hi</p>", { mode: "dark", nonce: "n1" });
  assert.match(bare, /^<!doctype html><html><head>/);
  assert.ok(bare.includes(SURFACE_CSP));
  assert.match(bare, /--apx-bg:#161615/);
  assert.match(bare, /var N="n1"/);
  // The APX Kit finds the phone's bridge and starts in its mode; forms run in the page and are never sent.
  assert.match(bare, /setAttribute\("data-ax-mode","dark"\)/);
  assert.match(bare, /window\.apx=Object\.freeze\(\{host:"apx",/);
  assert.match(SURFACE_CSP, /form-action 'none'/);
  const full = surfaceDoc("<html><head><title>x</title></head><body></body></html>", { mode: "light", nonce: "n2" });
  assert.match(full, /<head><meta charset="utf-8">/);
  assert.equal(full.match(/<head/g)?.length, 1);
});

test("only this page's prompts, after a real touch, reach the agent", () => {
  const msg = (m: object) => JSON.stringify({ apx: "n1", kind: "prompt", ...m });
  assert.deepEqual(readSurfaceMessage(msg({ text: " add milk ", gesture: true }), "n1"), { prompt: "add milk" });
  assert.equal(readSurfaceMessage(msg({ text: "spam", gesture: false }), "n1"), undefined);
  assert.equal(readSurfaceMessage(msg({ text: "other page", gesture: true }), "n2"), undefined);
  assert.equal(readSurfaceMessage("not json", "n1"), undefined);
});

test("a page says how tall its content is, so a widget in a chat takes just its room", () => {
  const msg = (m: object) => JSON.stringify({ apx: "n1", kind: "size", ...m });
  assert.deepEqual(readSurfaceMessage(msg({ h: 412 }), "n1"), { size: 412 });
  assert.equal(readSurfaceMessage(msg({ h: "tall" }), "n1"), undefined);
  assert.equal(readSurfaceMessage(msg({ h: 412 }), "n2"), undefined);
  assert.match(surfaceDoc("<p>hi</p>", { mode: "dark", nonce: "n1" }), /post\(\{kind:"size",h:h\}\)/);
});

test("mobile apps fill the viewport while widgets retain their safe inset", () => {
  const app = surfaceDoc('<main class="apx-widget">Example</main>', { mode: "dark", nonce: "n", layout: "app" });
  assert.match(app, /--apx-content-width:none;--apx-page-padding:0px/);
  const widget = surfaceDoc('<main class="apx-widget">Example</main>', { mode: "dark", nonce: "n" });
  assert.match(widget, /--apx-content-width:1100px;--apx-page-padding:clamp/);
});

test("a page reaches only its own store, database and declared services from the phone, under this view's surface id", () => {
  const msg = (m: object) => JSON.stringify({ apx: "n1", kind: "call", id: 7, ...m });
  assert.deepEqual(
    readSurfaceMessage(msg({ method: "store_get", params: { keys: ["btc"], surface: "x" } }), "n1", "s1"),
    {
      call: { id: 7, method: "surfaces.store_get", params: { keys: ["btc"], surface: "s1" } },
    },
  );
  assert.deepEqual(
    readSurfaceMessage(
      msg({ method: "fetch", params: { url: "https://api.example.com/x", surface: "x" } }),
      "n1",
      "s1",
    ),
    { call: { id: 7, method: "surfaces.fetch", params: { url: "https://api.example.com/x", surface: "s1" } } },
  );
  for (const method of ["export", "memory_clear", "surfaces.db_exec", "__proto__"])
    assert.deepEqual(readSurfaceMessage(msg({ method, params: {} }), "n1", "s1"), { refused: 7 }, method);
  assert.deepEqual(readSurfaceMessage(msg({ method: "db_query", params: "x" }), "n1", "s1"), { refused: 7 });
  assert.equal(readSurfaceMessage(msg({ method: "store_get", params: {} }), "n2", "s1"), undefined);
  const page = surfaceDoc("<p>hi</p>", { mode: "light", nonce: "n1" });
  assert.match(page, /window\.apx=Object\.freeze\(\{host:"apx",sendPrompt:sendPrompt,call:call,/);
});

test("an answer handed back to the page cannot end the injected script", () => {
  const js = surfaceResult("n1", { id: 3, ok: true, value: { values: { note: "</script><b>" } } });
  assert.doesNotMatch(js, /<\/script/);
  assert.match(js, /^window\.__apxResult&&window\.__apxResult\("n1",\{"id":3,"ok":true,/);
});

test("a web page shows as a browser shows it: light, its own styles, no APX bridge and nothing from the web", () => {
  const doc = pageDoc("<!doctype html><html><head><title>Q4</title></head><body><h1>Plan</h1></body></html>");
  assert.match(doc, /color-scheme:light/);
  assert.match(doc, /default-src 'none'/);
  assert.doesNotMatch(doc, /ReactNativeWebView|apx-bg|--apx-/);
  assert.match(doc, /<h1>Plan<\/h1>/);
});
