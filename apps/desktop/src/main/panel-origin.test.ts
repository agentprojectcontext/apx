import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { test } from "node:test";

const opened: string[] = [];
const key = Symbol.for("apx.test.panel-origin");
Object.assign(globalThis, { [key]: { shell: { openExternal: async (url: string) => void opened.push(url) } } });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "electron")
      return {
        url: `data:text/javascript,${encodeURIComponent('export const shell = globalThis[Symbol.for("apx.test.panel-origin")].shell; export const app = {}; export const net = {}; export const protocol = {}; export const session = {};')}`,
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});
const { guardPanel, isPanelFrame, isPanelPage, localOrigins, panelOrigins } = await import("./panel-origin.ts");
hook.deregister();
Reflect.deleteProperty(globalThis, key);

const places = {
  coreUrl: "http://127.0.0.1:7440",
  webUrl: "http://127.0.0.1:7441",
  packaged: false,
  tunnelUrl: undefined,
};

test("the panel comes from the connection in use; the dev server only counts from a checkout", () => {
  assert.deepEqual(localOrigins(places), ["http://127.0.0.1:7440", "http://127.0.0.1:7441"]);
  assert.deepEqual(localOrigins({ ...places, packaged: true }), ["http://127.0.0.1:7440"]);
  assert.deepEqual(panelOrigins(undefined, places), []);
  assert.deepEqual(panelOrigins({ mode: "local" }, places), localOrigins(places));
  assert.deepEqual(panelOrigins({ mode: "url", url: "https://apx.example.com" }, places), ["https://apx.example.com"]);
  assert.deepEqual(panelOrigins({ mode: "url", url: "http://apx.example.com:8080" }, places), [
    "http://apx.example.com:8080",
    "https://apx.example.com",
  ]);
  assert.deepEqual(panelOrigins({ mode: "ssh", target: "ops@box" }, places), []);
  assert.deepEqual(
    panelOrigins({ mode: "ssh", target: "ops@box" }, { ...places, tunnelUrl: "http://127.0.0.1:50123" }),
    ["http://127.0.0.1:50123"],
  );
});

test("a window of APX's own refuses navigations and redirects to anywhere but APX", () => {
  class Contents extends EventEmitter {
    open: ((details: { url: string }) => unknown) | undefined;
    setWindowOpenHandler(handler: (details: { url: string }) => unknown) {
      this.open = handler;
    }
  }
  const wc = new Contents();
  let origins = localOrigins(places);
  guardPanel(wc as unknown as Electron.WebContents, () => origins);
  const refused = (name: string, url: string, isMainFrame = true) => {
    let prevented = false;
    wc.emit(name, { url, isMainFrame, preventDefault: () => (prevented = true) });
    return prevented;
  };
  for (const name of ["will-navigate", "will-redirect"]) {
    for (const url of [
      "http://127.0.0.1:7440/?artifact=notes",
      "http://127.0.0.1:7441/",
      "apx-app://app/index.html?connect",
    ])
      assert.equal(refused(name, url), false, `${name} ${url}`);
    for (const url of [
      "https://evil.example/",
      "http://127.0.0.1:7442/",
      "https://127.0.0.1:7440/",
      "http://127.0.0.1:7440.evil.example/",
      "http://127.0.0.1:7440@evil.example/",
      "apx-app://other/index.html",
      "blob:http://127.0.0.1:7440/6f1c",
      "data:text/html,hi",
      "file:///etc/hosts",
      "not a url",
    ])
      assert.equal(refused(name, url), true, `${name} ${url}`);
    assert.equal(refused(name, "https://embedded.example/", false), false, "an embedded frame is not the panel");
  }
  // Another server chosen: the one left behind is no longer APX.
  origins = ["https://apx.example.com"];
  assert.equal(refused("will-navigate", "http://127.0.0.1:7440/"), true);
  assert.equal(refused("will-navigate", "https://apx.example.com/"), false);

  assert.deepEqual(wc.open?.({ url: "https://example.com/docs" }), { action: "deny" });
  assert.deepEqual(wc.open?.({ url: "file:///etc/hosts" }), { action: "deny" });
  assert.deepEqual(opened, ["https://example.com/docs"]);
  assert.equal(isPanelPage("http://127.0.0.1:7440/", []), false);
});

test("only the panel's own top page counts as the panel, by its real origin", () => {
  const frame = (origin: string) => ({ origin }) as unknown as Electron.WebFrameMain;
  const main = frame("http://127.0.0.1:7440");
  const sender = (mainFrame: Electron.WebFrameMain) => ({ mainFrame }) as unknown as Electron.WebContents;
  const origins = localOrigins(places);
  assert.equal(isPanelFrame(sender(main), main, origins), true);
  assert.equal(isPanelFrame(sender(main), frame("http://127.0.0.1:7440"), origins), false, "an embedded frame");
  assert.equal(isPanelFrame(sender(main), null, origins), false, "a frame already gone");
  // "null": a sandboxed document, whatever address served it.
  for (const origin of ["https://evil.example", "http://127.0.0.1:7442", "null", "apx-app://app"]) {
    const other = frame(origin);
    assert.equal(isPanelFrame(sender(other), other, origins), false, origin);
  }
});
