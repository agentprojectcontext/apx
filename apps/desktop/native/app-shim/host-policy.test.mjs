import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLaunch, samePanelDocument, trustedPanel } from "./host-policy.cjs";

const origin = "http://127.0.0.1:7496";
const frame = { url: `${origin}/?artifact=srf_fixture` };
const webContents = { mainFrame: frame };
const pages = new Map([["fixture", { webContents, panelURL: frame.url }]]);

test("only the known view's main frame on the test core origin is trusted", () => {
  assert.equal(trustedPanel({ sender: webContents, senderFrame: frame }, pages, origin), true);
  assert.equal(trustedPanel({ sender: {}, senderFrame: frame }, pages, origin), false);
  assert.equal(trustedPanel({ sender: webContents, senderFrame: { ...frame } }, pages, origin), false);
  assert.equal(trustedPanel({ sender: webContents, senderFrame: frame }, new Map(), origin), false);
});

test("foreign, provisional and detached frames cannot obtain the core token", () => {
  for (const url of ["https://example.com", "about:blank", "", "not a URL"]) {
    const otherFrame = { url };
    const other = { mainFrame: otherFrame };
    assert.equal(
      trustedPanel(
        { sender: other, senderFrame: otherFrame },
        new Map([["fixture", { webContents: other, panelURL: frame.url }]]),
        origin,
      ),
      false,
    );
  }
  const detached = {
    get mainFrame() {
      throw new Error("Frame is gone");
    },
  };
  assert.equal(
    trustedPanel(
      { sender: detached, senderFrame: frame },
      new Map([["fixture", { webContents: detached, panelURL: frame.url }]]),
      origin,
    ),
    false,
  );
});

test("other documents on the same core cannot inherit the panel's token access", () => {
  for (const url of [
    `${origin}/surfaces/fixture.html`,
    `${origin}/?artifact=srf_other`,
    `${origin}/`,
    `${origin}/?artifact=srf_fixture&redirect=other`,
  ]) {
    const otherFrame = { url };
    const other = { mainFrame: otherFrame };
    const tracked = new Map([["fixture", { webContents: other, panelURL: frame.url }]]);
    assert.equal(trustedPanel({ sender: other, senderFrame: otherFrame }, tracked, origin), false, url);
  }
});

test("the panel navigation policy permits its own document and fragments, not a replacement document", () => {
  assert.equal(samePanelDocument(`${frame.url}#notes`, frame.url), true);
  assert.equal(samePanelDocument(`${origin}/surfaces/fixture.html`, frame.url), false);
  assert.equal(samePanelDocument(`${origin}/?artifact=srf_other`, frame.url), false);
  assert.equal(samePanelDocument("https://example.com/", frame.url), false);
  assert.equal(samePanelDocument("not a URL", frame.url), false);
  assert.equal(samePanelDocument(frame.url, undefined), false);
  const fragment = { url: `${frame.url}#notes` };
  const sender = { mainFrame: fragment };
  const tracked = new Map([["fixture", { webContents: sender, panelURL: frame.url }]]);
  assert.equal(trustedPanel({ sender, senderFrame: fragment }, tracked, origin), true);
});

test("native launch accepts only a registered app identity and a bounded channel name", () => {
  const entry = { bundleId: "org.apx.shim.prototype.notes", artifact: "srf_fixture", title: "Acme Notes" };
  const id = `--app-shim-id=${entry.bundleId}`;
  assert.deepEqual(parseLaunch([id, "--app-shim-channel=org.apx.Mojo.123"], [entry]), {
    id: entry.bundleId,
    channel: "org.apx.Mojo.123",
    entry,
  });
  assert.equal(parseLaunch([id, "--app-shim-channel=/tmp/other"], [entry]), undefined);
  assert.equal(parseLaunch([id, `--app-shim-channel=${"a".repeat(201)}`], [entry]), undefined);
  assert.equal(parseLaunch([id], [entry]), undefined);
  assert.equal(parseLaunch(["--app-shim-id=unknown", "--app-shim-channel=org.apx.Mojo.123"], [entry]), undefined);
});
