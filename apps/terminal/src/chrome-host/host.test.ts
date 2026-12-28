// The Chrome host against a Chrome that answers like APX's extension: only the APX group, every load guarded, and the
// owner's Cancel respected. The real extension and Chromium are exercised in apps/chrome-extension/control.test.ts.
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { CHROME_EXTENSION_ORIGIN, type ChromeRequest } from "@apx/protocol";
import type { ApxClient, ApxSocket } from "@apx/protocol/client";
import { manualTimers } from "../../../core/src/testkit/platform.ts";
import { runChromeHost } from "./host.ts";
import { createChromeTabs } from "./tabs.ts";
import { ExtensionLink, encodeFrame, frameReader, MAX_IN } from "./wire.ts";

type FakeTab = { url: string; title: string; group: boolean };

/** Chrome with APX's extension: tabs (some in the APX group) and the commands the host sent them. */
function fakeChrome(start: Record<number, FakeTab> = {}) {
  const tabs = new Map(Object.entries(start).map(([id, t]) => [Number(id), t]));
  const sent: ChromeRequest[] = [];
  /** What the tabs show, and whether Chrome paints one that is not in front (it does once shown). */
  const screen = { picture: "A", painting: true, screencast: true, visibility: "hidden" };
  let next = 100;
  const link: ExtensionLink = new ExtensionLink((frame) => {
    const m = frame as ChromeRequest;
    sent.push(m);
    const ok = (result: unknown) => queueMicrotask(() => link.receive({ t: "res", id: m.id, ok: true, result }));
    const fail = (error: string) => queueMicrotask(() => link.receive({ t: "res", id: m.id, ok: false, error }));
    if (m.t === "list")
      return ok([...tabs].filter(([, t]) => t.group).map(([tab, t]) => ({ tab, url: t.url, title: t.title })));
    if (m.t === "open") {
      const tab = next++;
      tabs.set(tab, { url: "about:blank", title: "", group: true });
      return ok({ tab });
    }
    const t = tabs.get(m.tab);
    if (!t?.group) return fail("that tab is not in Chrome's APX group");
    if (m.t === "close") {
      tabs.delete(m.tab);
      return ok(null);
    }
    if (m.t === "show") {
      screen.painting = true;
      return ok(null);
    }
    if (m.method === "Page.startScreencast" && !screen.screencast) return fail("not allowed: Page.startScreencast");
    if (m.method === "Page.captureScreenshot")
      return screen.painting ? ok({ data: screen.picture }) : fail("Unable to capture screenshot");
    if (m.method === "Page.getLayoutMetrics")
      return ok({
        cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 1000, clientHeight: 600 },
        visualViewport: { clientWidth: 2000 },
      });
    if (m.method === "Page.navigate") {
      const url = String(m.params?.url);
      t.url = url;
      t.title = `Page at ${new URL(url).pathname}`;
      ok({ frameId: "f1" });
      queueMicrotask(() => {
        link.receive({ t: "event", tab: m.tab, method: "Page.frameNavigated", params: { frame: { url } } });
        link.receive({ t: "event", tab: m.tab, method: "Page.loadEventFired", params: {} });
      });
      return;
    }
    if (m.method === "Page.getFrameTree") return ok({ frameTree: { frame: { id: "f1" } } });
    if (m.method === "Page.createIsolatedWorld") return ok({ executionContextId: 1 });
    if (m.method === "Runtime.evaluate") return ok({ result: { value: screen.visibility } });
    if (m.method === "Page.getNavigationHistory")
      return ok({ currentIndex: 0, entries: [{ id: 1, url: t.url, title: t.title }] });
    return ok({});
  });
  return { link, tabs, sent, screen, cdp: () => sent.flatMap((m) => (m.t === "cdp" ? [m.method] : [])) };
}

const driver = (chrome: ReturnType<typeof fakeChrome>, timers?: ReturnType<typeof manualTimers>) =>
  createChromeTabs({ link: chrome.link, blockedPorts: new Set(["7440"]), selectAllModifiers: 4, timers });

/** Lets every answer the fake Chrome queued arrive. */
const answered = () => new Promise((resolve) => setImmediate(resolve));
type Frame = { seq: number; data?: string; width: number; height: number };

test("the agent sees only the APX group's tabs, and a tab the owner moves in", async () => {
  const chrome = fakeChrome({
    1: { url: "https://mail.example/inbox", title: "Inbox", group: false },
    2: { url: "https://northwind.example/orders", title: "Orders", group: true },
  });
  const tabs = driver(chrome);
  const listed = (await tabs.handle("browser.tabs", {})) as { tabs: Array<{ tab: string; profile: string }> };
  assert.deepEqual(
    listed.tabs.map((t) => [t.tab, t.profile]),
    [["c2", "shared"]],
  );
  const moved = chrome.tabs.get(1);
  if (moved) moved.group = true;
  chrome.link.receive({ t: "tabs" });
  const again = (await tabs.handle("browser.tabs", {})) as { tabs: Array<{ tab: string }> };
  assert.deepEqual(again.tabs.map((t) => t.tab).sort(), ["c1", "c2"]);
  await assert.rejects(tabs.handle("browser.snapshot", { tab: "c9", max_chars: 1000 }), /no tab c9/);
});

test("a new tab opens in the group, guarded, and loads its page", async () => {
  const chrome = fakeChrome();
  const tabs = driver(chrome);
  await assert.rejects(
    tabs.handle("browser.open", { url: "http://127.0.0.1:7440/", profile: "shared", by: "roby" }),
    /that is APX itself/,
  );
  assert.equal(chrome.sent.length, 0, "nothing opens for an address that is refused");
  const opened = (await tabs.handle("browser.open", {
    url: "https://northwind.example/orders",
    profile: "shared",
    by: "roby",
  })) as { tab: string; url: string; title: string; control: { kind: string; by?: string } };
  assert.equal(opened.tab, "c100");
  assert.equal(opened.url, "https://northwind.example/orders");
  assert.equal(opened.title, "Page at /orders");
  assert.deepEqual(opened.control.kind === "agent" && opened.control.by, "roby");
  assert.deepEqual(chrome.cdp().slice(0, 5), [
    "Page.enable",
    "DOM.enable",
    "Accessibility.enable",
    "Fetch.enable",
    "Page.navigate",
  ]);
  await assert.rejects(
    tabs.handle("browser.open", { url: "https://northwind.example/", profile: "agent:scout", by: "scout" }),
    /profile of its own/,
  );
});

const MINUTE = 60_000;
const openAs = async (tabs: ReturnType<typeof driver>, by: string, url: string) => {
  const { tab } = (await tabs.handle("browser.open", { url, profile: "shared", by })) as { tab: string };
  await tabs.handle("browser.hold", { run: `run_${by}`, tabs: [tab] });
  return tab;
};
const endTurn = (tabs: ReturnType<typeof driver>, by: string) =>
  tabs.handle("browser.hold", { run: `run_${by}`, tabs: [] });
/** Lets a timer's own chain of requests to the fake Chrome finish. */
const settled = async () => {
  for (let i = 0; i < 10; i++) await answered();
};

test("a tab whose turn ended is used again for its page or site; one in use never is", async () => {
  const chrome = fakeChrome();
  const tabs = driver(chrome);
  const first = await openAs(tabs, "roby", "https://northwind.example/orders");
  assert.notEqual(await openAs(tabs, "scout", "https://northwind.example/orders"), first, "still in a running turn");
  await endTurn(tabs, "roby");
  await endTurn(tabs, "scout");
  assert.equal(await openAs(tabs, "nilo", "https://northwind.example/late"), first, "same site");
  assert.equal(chrome.tabs.get(100)?.url, "https://northwind.example/late");
  const other = await openAs(tabs, "roby", "https://acme.example/");
  assert.equal(chrome.tabs.size, 3, "another site gets a tab of its own");
  await endTurn(tabs, "roby");
  const [a, b] = await Promise.all([
    openAs(tabs, "roby", "https://acme.example/a"),
    openAs(tabs, "zoe", "https://acme.example/b"),
  ]);
  assert.notEqual(a, b, "two agents asking at once never share one");
  assert.ok([a, b].includes(other));
});

test("a tab the owner shared is used only for the page it shows, as they left it, and never closed", async () => {
  const chrome = fakeChrome({ 2: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const timers = manualTimers();
  const tabs = driver(chrome, timers);
  assert.equal(await openAs(tabs, "roby", "https://northwind.example/late"), "c100");
  assert.equal(await openAs(tabs, "scout", "https://northwind.example/orders#top"), "c2");
  assert.equal(chrome.sent.filter((m) => m.t === "cdp" && m.tab === 2 && m.method === "Page.navigate").length, 0);
  await endTurn(tabs, "scout");
  timers.tick(60 * MINUTE);
  await settled();
  assert.ok(chrome.tabs.has(2));
});

test("a tab APX opened closes once idle, unless a turn holds it, the owner looks at it or a draft is in it", async () => {
  const chrome = fakeChrome();
  const timers = manualTimers();
  const tabs = driver(chrome, timers);
  await openAs(tabs, "roby", "https://northwind.example/orders");
  timers.tick(20 * MINUTE);
  await settled();
  assert.ok(chrome.tabs.has(100), "its turn goes on");
  await endTurn(tabs, "roby");
  chrome.screen.visibility = "visible";
  timers.tick(16 * MINUTE);
  await settled();
  assert.ok(chrome.tabs.has(100), "in front of the owner");
  chrome.screen.visibility = "hidden";
  timers.tick(16 * MINUTE);
  await settled();
  assert.ok(!chrome.tabs.has(100));

  await openAs(tabs, "roby", "https://northwind.example/new");
  // The fake has no such element: what counts is that the agent was typing in the page.
  await tabs.handle("browser.type", { tab: "c101", ref: "e1", text: "Draft", by: "roby" }).catch(() => {});
  await endTurn(tabs, "roby");
  timers.tick(60 * MINUTE);
  await settled();
  assert.ok(chrome.tabs.has(101), "a draft waits for the owner");
  assert.notEqual(await openAs(tabs, "scout", "https://northwind.example/new"), "c101");
});

test("a core that went away leaves no tab taken", async () => {
  const chrome = fakeChrome();
  const tabs = driver(chrome);
  const tab = await openAs(tabs, "roby", "https://northwind.example/orders");
  tabs.releaseAll();
  assert.equal(await openAs(tabs, "scout", "https://northwind.example/orders"), tab);
});

test("every document load in a driven tab passes the same guard", async () => {
  const chrome = fakeChrome({ 5: { url: "https://northwind.example/", title: "Northwind", group: true } });
  driver(chrome);
  for (const [url, expected] of [
    ["http://127.0.0.1:7440/?quick", "Fetch.failRequest"],
    ["http://169.254.169.254/latest", "Fetch.failRequest"],
    ["https://northwind.example/next", "Fetch.continueRequest"],
  ] as const) {
    chrome.sent.length = 0;
    chrome.link.receive({
      t: "event",
      tab: 5,
      method: "Fetch.requestPaused",
      params: { requestId: "r1", request: { url } },
    });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(chrome.cdp(), [expected], url);
  }
});

test("when the owner presses Cancel on Chrome's bar, APX stays out of that tab until handed back", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/", title: "Northwind", group: true } });
  const tabs = driver(chrome);
  await tabs.handle("browser.tabs", {});
  chrome.link.receive({ t: "detached", tab: 7, reason: "canceled_by_user" });
  await assert.rejects(
    tabs.handle("browser.navigate", { tab: "c7", url: "https://northwind.example/a", by: "roby" }),
    /the owner stopped APX in tab c7/,
  );
  await assert.rejects(tabs.handle("browser.snapshot", { tab: "c7", max_chars: 1000 }), /the owner stopped APX/);
  await tabs.handle("browser.control", { tab: "c7", mode: "idle" });
  const r = (await tabs.handle("browser.navigate", { tab: "c7", url: "https://northwind.example/a", by: "roby" })) as {
    url: string;
  };
  assert.equal(r.url, "https://northwind.example/a");
});

test("a tab showing APX itself is never read or driven, however it got into the group", async () => {
  const chrome = fakeChrome({ 8: { url: "http://127.0.0.1:7440/?quick", title: "APX", group: true } });
  const tabs = driver(chrome);
  await assert.rejects(tabs.handle("browser.snapshot", { tab: "c8", max_chars: 1000 }), /shows APX itself/);
  await assert.rejects(tabs.handle("browser.click", { tab: "c8", ref: "e1", by: "roby" }), /shows APX itself/);
  const listed = (await tabs.handle("browser.tabs", {})) as { tabs: Array<{ control: { kind: string } }> };
  assert.equal(listed.tabs[0]?.control.kind, "idle", "a refused tab is not marked as the agent's");
});

test("what needs APX's own browser is refused with a reason", async () => {
  const chrome = fakeChrome({ 3: { url: "https://northwind.example/", title: "Northwind", group: true } });
  const tabs = driver(chrome);
  await assert.rejects(
    tabs.handle("browser.evaluate", {
      tab: "c3",
      script: "1",
      origin: "https://northwind.example",
      document: "d",
      by: "roby",
    }),
    /only in APX's own browser/,
  );
  await assert.rejects(tabs.handle("browser.handoff", { tab: "c3", reason: "sign in", by: "roby" }), /ask them/);
  await assert.rejects(tabs.handle("browser.import_cookies", { source: "chrome", domains: ["a.example"] }), /logins/);
});

test("native frames survive any chunking, and a size Chrome never sends ends the stream", () => {
  const got: unknown[] = [];
  const read = frameReader((m) => got.push(m));
  const bytes = Buffer.concat([encodeFrame({ t: "tabs" }), encodeFrame({ a: "é".repeat(50) })]);
  for (const byte of bytes) read(Buffer.from([byte]));
  assert.deepEqual(got, [{ t: "tabs" }, { a: "é".repeat(50) }]);
  const huge = Buffer.alloc(4);
  huge.writeUInt32LE(MAX_IN + 1);
  assert.throws(() => read(huge), /invalid native message size/);
  assert.throws(() => encodeFrame({ big: "x".repeat(1024 * 1024) }), /too large/);
});

test("the host serves only APX's extension, lends the group as a node, and ends with Chrome", async () => {
  const io = { input: new PassThrough(), write: (_: Buffer) => {} };
  const client = { connect: async () => assert.fail("never connects") } as unknown as ApxClient;
  await assert.rejects(
    runChromeHost({ origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/", io, client, corePort: "7440" }),
    /only APX's Chrome extension/,
  );

  let serve: ((method: string, params: unknown) => unknown) | undefined;
  let caps: string[] = [];
  let closeSocket = () => {};
  const socket = {
    onRequest: (fn: typeof serve) => {
      serve = fn;
    },
    closed: new Promise<void>((resolve) => {
      closeSocket = resolve;
    }),
    close: () => closeSocket(),
  } as unknown as ApxSocket;
  const fake = {
    connect: async (_role: string, c: string[]) => {
      caps = c;
      return socket;
    },
  } as unknown as ApxClient;
  const input = new PassThrough();
  // Chrome's side: answers the host's list request with one grouped tab.
  const answer = frameReader((m) => {
    const req = m as ChromeRequest;
    if (req.t === "list")
      input.write(
        encodeFrame({
          t: "res",
          id: req.id,
          ok: true,
          result: [{ tab: 4, url: "https://northwind.example/", title: "Northwind" }],
        }),
      );
  });
  const running = runChromeHost({
    origin: CHROME_EXTENSION_ORIGIN,
    io: { input, write: (frame) => answer(frame) },
    client: fake,
    corePort: "7440",
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(caps, ["chrome"]);
  const listed = (await serve?.("browser.tabs", {})) as { tabs: Array<{ tab: string }> };
  assert.deepEqual(
    listed.tabs.map((t) => t.tab),
    ["c4"],
  );
  input.end();
  await running;
});

/** What the extension relays when Chrome paints a frame of a tab's screencast. */
const paint = (chrome: ReturnType<typeof fakeChrome>, tab: number, data: string, sessionId = 1) =>
  chrome.link.receive({
    t: "event",
    tab,
    method: "Page.screencastFrame",
    params: { data, sessionId, metadata: { deviceWidth: 900, deviceHeight: 500 } },
  });
const clipped = (chrome: ReturnType<typeof fakeChrome>) =>
  chrome.sent.filter((m) => m.t === "cdp" && m.method === "Page.captureScreenshot" && "clip" in (m.params ?? {}));
const count = (chrome: ReturnType<typeof fakeChrome>, method: string) =>
  chrome.cdp().filter((m) => m === method).length;

test("the owner watches a tab of their Chrome from its screencast, acknowledged, without it being brought to the front", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const timers = manualTimers();
  const tabs = driver(chrome, timers);
  const first = tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 2000 }) as Promise<Frame>;
  await answered();
  const start = chrome.sent.find((m) => m.t === "cdp" && m.method === "Page.startScreencast");
  assert.deepEqual(start?.t === "cdp" && start.params, {
    format: "jpeg",
    quality: 60,
    maxWidth: 720,
    maxHeight: 1440,
    everyNthFrame: 1,
  });
  paint(chrome, 7, "F1", 11);
  assert.deepEqual(await first, { seq: 1, mime: "image/jpeg", data: "F1", width: 900, height: 500 });
  await answered();
  const acks = () => chrome.sent.filter((m) => m.t === "cdp" && m.method === "Page.screencastFrameAck");
  assert.equal(acks().length, 1);
  const ack = acks()[0];
  assert.deepEqual(ack?.t === "cdp" && ack.params, { sessionId: 11 });

  const same = (await tabs.handle("browser.frame", { tab: "c7", after: 1, max_width: 720, wait_ms: 0 })) as Frame;
  assert.deepEqual(same, { seq: 1, mime: "image/jpeg", width: 900, height: 500 });
  assert.equal(count(chrome, "Page.startScreencast"), 1, "started once, however many calls");

  // A frame right after the last acknowledgement is acknowledged only once 80 ms have passed.
  const next = tabs.handle("browser.frame", { tab: "c7", after: 1, max_width: 720, wait_ms: 2000 }) as Promise<Frame>;
  await answered();
  paint(chrome, 7, "F2", 12);
  const changed = await next;
  assert.deepEqual([changed.seq, changed.data], [2, "F2"]);
  await answered();
  assert.equal(acks().length, 1);
  timers.tick(80);
  await answered();
  assert.equal(acks().length, 2);

  assert.equal(clipped(chrome).length, 0, "a scaled clip would squash the owner's real tab");
  assert.ok(!chrome.sent.some((m) => m.t === "show"), "the owner keeps the tab they are in");
  assert.equal(count(chrome, "Page.stopScreencast"), 0);
  timers.tick(8000);
  assert.equal(count(chrome, "Page.stopScreencast"), 1, "it stops once nobody asks for a frame");
});

test("a very different width restarts the screencast; a similar one does not", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const tabs = driver(chrome, manualTimers());
  await tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 0 });
  await tabs.handle("browser.frame", { tab: "c7", max_width: 800, wait_ms: 0 });
  assert.equal(count(chrome, "Page.startScreencast"), 1);
  await tabs.handle("browser.frame", { tab: "c7", max_width: 1280, wait_ms: 0 });
  await answered();
  assert.equal(count(chrome, "Page.startScreencast"), 2);
  assert.equal(count(chrome, "Page.stopScreencast"), 1);
});

test("a page that sends no frame is pictured by one still, with no clip", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const timers = manualTimers();
  const tabs = driver(chrome, timers);
  const waiting = tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 5000 }) as Promise<Frame>;
  await answered();
  assert.equal(count(chrome, "Page.captureScreenshot"), 0);
  timers.tick(1500);
  const frame = await waiting;
  assert.equal(frame.data, "A");
  const shot = chrome.sent.find((m) => m.t === "cdp" && m.method === "Page.captureScreenshot");
  assert.deepEqual(shot?.t === "cdp" && shot.params, { format: "jpeg", quality: 60 });
  assert.equal(count(chrome, "Page.captureScreenshot"), 1);
  timers.tick(5000);
  await answered();
  assert.equal(count(chrome, "Page.captureScreenshot"), 1, "a screencast that works is not followed by more stills");
});

test("an extension that refuses the screencast gets plain stills, never a clip", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  chrome.screen.screencast = false;
  const timers = manualTimers();
  const tabs = driver(chrome, timers);
  const first = (await tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 2000 })) as Frame;
  assert.equal(first.data, "A");
  chrome.screen.picture = "B";
  const next = tabs.handle("browser.frame", { tab: "c7", after: first.seq, max_width: 720, wait_ms: 5000 });
  await answered();
  assert.equal(count(chrome, "Page.captureScreenshot"), 1, "no more than one still every 2 s");
  timers.tick(2000);
  assert.equal(((await next) as Frame).data, "B");
  assert.equal(clipped(chrome).length, 0);
});

test("a Chrome tab the owner took back, detached or closed is not pictured", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const tabs = driver(chrome, manualTimers());
  await tabs.handle("browser.tabs", {});
  await tabs.handle("browser.control", { tab: "c7", mode: "user" });
  const frame = (await tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 0 })) as Frame;
  assert.equal(frame.data, undefined);
  assert.ok(!chrome.cdp().includes("Page.startScreencast"));
  assert.ok(!chrome.cdp().includes("Page.captureScreenshot"));

  await tabs.handle("browser.control", { tab: "c7", mode: "idle" });
  await tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 0 });
  assert.equal(count(chrome, "Page.startScreencast"), 1);
  chrome.link.receive({ t: "detached", tab: 7, reason: "replaced_with_devtools" });
  await tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 0 });
  assert.equal(count(chrome, "Page.startScreencast"), 2, "a detached tab starts its screencast afresh");
  chrome.tabs.delete(7);
  chrome.link.receive({ t: "detached", tab: 7, reason: "target_closed" });
  await assert.rejects(tabs.handle("browser.frame", { tab: "c7", max_width: 720, wait_ms: 0 }), /no tab c7/);
});

test("an agent's screenshot of a Chrome tab brings it to the front first", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const tabs = driver(chrome, manualTimers());
  const shot = (await tabs.handle("browser.screenshot", { tab: "c7" })) as { data: string };
  assert.equal(shot.data, "A");
  const order = chrome.sent.flatMap((m) =>
    m.t === "show" ? ["show"] : m.t === "cdp" && m.method === "Page.captureScreenshot" ? ["shot"] : [],
  );
  assert.deepEqual(order, ["show", "shot"]);
});

test("the owner opening a tab from its card brings it to the front with its window", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const tabs = driver(chrome, manualTimers());
  assert.deepEqual(await tabs.handle("browser.show", { tab: "c7" }), { ok: true });
  assert.deepEqual(
    chrome.sent.filter((m) => m.t === "show").map((m) => m.t === "show" && [m.tab, m.focus]),
    [[7, true]],
  );
  await assert.rejects(tabs.handle("browser.show", { tab: "c9" }), /no tab c9/);
});

test("Chrome itself comes in front of the other apps once its tab is, and a computer that cannot is no failure", async () => {
  const chrome = fakeChrome({ 7: { url: "https://northwind.example/orders", title: "Orders", group: true } });
  const order: string[] = [];
  const at = (toFront: () => Promise<void>) =>
    createChromeTabs({
      link: chrome.link,
      blockedPorts: new Set(["7440"]),
      selectAllModifiers: 4,
      timers: manualTimers(),
      toFront,
    });
  await at(async () => {
    order.push(chrome.sent.at(-1)?.t ?? "", "front");
  }).handle("browser.show", { tab: "c7" });
  assert.deepEqual(order, ["show", "front"]);
  const failing = at(() => Promise.reject(new Error("no such app")));
  assert.deepEqual(await failing.handle("browser.show", { tab: "c7" }), { ok: true });
  // An agent's screenshot of a tab never takes the owner away from what they are in.
  order.length = 0;
  await at(async () => {
    order.push("front");
  }).handle("browser.screenshot", { tab: "c7" });
  assert.deepEqual(order, []);
});
