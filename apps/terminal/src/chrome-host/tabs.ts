// The browser.* methods on the owner's Chrome: the tabs of its "APX" group, driven with the same CdpPage as APX's own
// browsers, through APX's extension. The owner shares a tab by moving it into the group; their other tabs are never
// seen. What needs APX's own browser (its profiles, page JavaScript) is refused with a reason.
import {
  BROWSER_FILL_SECRET,
  BROWSER_HOLD,
  BrowserFillSecret,
  browserMethods,
  ChromeTabRow,
  chromeTab,
  chromeTabId,
  createTabHolds,
  type TabControl,
  type TabInfo,
} from "@apx/protocol";
import { assertNavigable, CdpPage, scrubDeep } from "@apx/protocol/cdp";
import { ApxError } from "@apx/protocol/client";
import type { ExtensionLink } from "./wire.ts";

const NAV_TIMEOUT_MS = 10_000;
/** No frame asked for this long: the tab's screencast stops. */
const IDLE_MS = 8_000;
/** Frames are acknowledged at most this often (about 12 a second), which is what paces Chrome. */
const MIN_FRAME_MS = 80;
/** A page that paints nothing new sends no frame: one still is taken if none came this soon after starting. */
const FIRST_STILL_MS = 1_500;
/** Without a screencast (an older extension), the tab is pictured by a still this often. */
const STILL_EVERY_MS = 2_000;
const QUALITY = 60;
/** A different width asked by more than this share restarts the screencast. */
const WIDTH_SLACK = 0.25;
/** A tab APX opened that nobody used for this long is closed, unless a turn holds it or the owner may be in it. */
const TAB_IDLE_MS = 15 * 60_000;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "0.0.0.0"]);

type Frame = { seq: number; data?: string; width: number; height: number };
/** The clock pictures are paced by; tests pass a manual one. `after` returns what cancels it. */
type Timers = { now(): number; after(ms: number, callback: () => void): () => void };
const realTimers: Timers = {
  now: Date.now,
  after(ms, callback) {
    // The connection to Chrome keeps the host running, never a tab's idle time.
    const t = setTimeout(callback, ms).unref();
    return () => clearTimeout(t);
  },
};

type Tab = {
  chrome: number;
  page: CdpPage;
  control: TabControl;
  url: string;
  title: string;
  /** The tab's DevTools domains turned on (after the debugger attached); dropped when it detaches. */
  ready: Promise<void> | undefined;
  /** The last picture shown to the owner; `seq` grows each time it changes. */
  frame: Frame;
  /** The screencast while someone watches the tab; `plain` when Chrome refused it and stills stand in. */
  cast: { maxWidth: number; plain: boolean } | undefined;
  lastAck: number;
  /** Cancels the idle stop and the next still. */
  idle: (() => void) | undefined;
  still: (() => void) | undefined;
  /** Calls waiting for a newer frame. */
  waiters: Set<() => void>;
  /** APX opened it: one the owner moved into the group is never sent elsewhere or closed by APX. */
  opened: boolean;
  /** Something was typed and the page has not moved on: it may be a draft left for the owner. */
  typed: boolean;
  /** Cancels the idle close. */
  expiry: (() => void) | undefined;
};

/** The address without its fragment, and its site. */
function addressOf(url: string): { page: string; site: string } | undefined {
  try {
    const u = new URL(url);
    u.hash = "";
    return { page: u.href, site: u.origin };
  } catch {
    return undefined;
  }
}

export function createChromeTabs(deps: {
  link: ExtensionLink;
  /** APX's own ports: a tab never loads APX itself (it would hold the owner's controls). */
  blockedPorts: ReadonlySet<string>;
  selectAllModifiers: number;
  timers?: Timers;
  /** Brings Chrome in front of the other apps, where focusing its window does not. */
  toFront?: () => Promise<void>;
}) {
  const timers = deps.timers ?? realTimers;
  const tabs = new Map<number, Tab>();
  const loads = new Map<number, () => void>();
  // The turn that used a tab ended: any agent may go on in it, and its idle time starts.
  const holds = createTabHolds((id) => {
    const t = tabs.get(chromeTabId(id) ?? -1);
    if (t) release(t);
  });
  const sendTo =
    (tab: number) =>
    <T>(method: string, params?: object) =>
      deps.link.request<T>({ t: "cdp", tab, method, params: (params ?? {}) as Record<string, unknown> });

  const add = (row: ChromeTabRow): Tab => {
    const t: Tab = {
      chrome: row.tab,
      page: new CdpPage(sendTo(row.tab), { selectAllModifiers: deps.selectAllModifiers, ownersBrowser: true }),
      control: { kind: "idle" },
      url: row.url,
      title: row.title,
      ready: undefined,
      frame: { seq: 0, width: 0, height: 0 },
      cast: undefined,
      lastAck: Number.NEGATIVE_INFINITY,
      idle: undefined,
      still: undefined,
      waiters: new Set(),
      opened: false,
      typed: false,
      expiry: undefined,
    };
    tabs.set(row.tab, t);
    return t;
  };

  /** The group as Chrome has it now: a tab the owner moved in appears, one closed or moved out goes. */
  async function sync(): Promise<void> {
    const rows = ChromeTabRow.array().parse(await deps.link.request({ t: "list" }));
    const seen = new Set(rows.map((r) => r.tab));
    for (const [id, t] of tabs) if (!seen.has(id)) drop(t);
    for (const row of rows) {
      const t = tabs.get(row.tab) ?? add(row);
      if (!t.ready) {
        t.url = row.url;
        t.title = row.title;
      }
    }
  }

  const info = (t: Tab): TabInfo => ({
    tab: chromeTab(t.chrome),
    url: t.page.scrub(t.url),
    title: t.page.scrub(t.title),
    profile: "shared",
    control: t.control,
    consent_epoch: t.page.consentEpoch,
  });

  async function get(id: string): Promise<Tab> {
    const n = chromeTabId(id);
    if (n !== undefined && !tabs.has(n)) await sync();
    const t = n === undefined ? undefined : tabs.get(n);
    if (!t) throw new ApxError({ code: "not_found", message: `no tab ${id} in Chrome's APX group` });
    return t;
  }

  /** Turns the tab's DevTools domains on once per attach; every document load passes the same guard as a direct one. */
  function prepare(t: Tab): Promise<void> {
    t.ready ??= (async () => {
      const send = sendTo(t.chrome);
      // Runtime.enable is deliberately not called: pages can notice it.
      await send("Page.enable");
      await send("DOM.enable");
      await send("Accessibility.enable");
      await send("Fetch.enable", { patterns: [{ resourceType: "Document" }] });
    })().catch((error: unknown) => {
      t.ready = undefined;
      throw error;
    });
    return t.ready;
  }

  /**
   * A tab that shows APX itself holds the owner's controls: it is never read or driven, however it got into the group
   * (a page that opened it, the owner dragging it in). Checked on the tab's live address.
   */
  async function assertNotApx(t: Tab): Promise<void> {
    await refresh(t);
    let u: URL | undefined;
    try {
      u = new URL(t.url);
    } catch {}
    if (u && LOOPBACK.has(u.hostname) && deps.blockedPorts.has(u.port || "80"))
      throw new ApxError({ code: "bad_request", message: "this tab shows APX itself: APX never works in it" });
  }

  /** The agent drives the tab; while the owner holds it, or another agent drives it, it is refused. */
  async function drive(id: string, by: string): Promise<Tab> {
    const t = await get(id);
    if (t.control.kind === "user")
      throw new ApxError({
        code: "paused_by_user",
        message: `the owner stopped APX in tab ${id}: open a new tab if you still need one`,
      });
    if (t.control.kind === "agent" && t.control.by !== by)
      throw new ApxError({ code: "paused_by_user", message: `tab ${id} is in use by ${t.control.by}` });
    await prepare(t);
    await assertNotApx(t);
    t.control = { kind: "agent", by, since: new Date().toISOString() };
    return t;
  }

  async function read(id: string): Promise<Tab> {
    const t = await get(id);
    if (t.control.kind === "user")
      throw new ApxError({
        code: "paused_by_user",
        message: `the owner stopped APX in tab ${id}: open a new tab if you still need one`,
      });
    await prepare(t);
    await assertNotApx(t);
    return t;
  }

  async function refresh(t: Tab): Promise<void> {
    const h = await sendTo(t.chrome)<{ currentIndex: number; entries: Array<{ url: string; title: string }> }>(
      "Page.getNavigationHistory",
    );
    const cur = h.entries[h.currentIndex];
    if (cur) {
      t.url = cur.url;
      t.title = cur.title;
    }
  }

  async function settle(t: Tab, ms = NAV_TIMEOUT_MS): Promise<void> {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        loads.delete(t.chrome);
        resolve();
      }
      loads.set(t.chrome, done);
    });
    await refresh(t);
  }

  async function load(t: Tab, url: string): Promise<void> {
    assertNavigable(url, deps.blockedPorts);
    const waiting = settle(t);
    await sendTo(t.chrome)("Page.navigate", { url });
    await waiting;
  }

  /** Forgets the tab's screencast (Chrome ends it when the debugger detaches), waking whoever waits. */
  function forget(t: Tab): void {
    t.idle?.();
    t.still?.();
    t.idle = undefined;
    t.still = undefined;
    t.cast = undefined;
    for (const w of [...t.waiters]) w();
  }
  function drop(t: Tab): void {
    forget(t);
    t.expiry?.();
    tabs.delete(t.chrome);
  }

  function release(t: Tab): void {
    if (t.control.kind === "agent") t.control = { kind: "idle" };
    expireLater(t);
  }
  /** Starts the tab's idle time over. */
  function expireLater(t: Tab): void {
    t.expiry?.();
    t.expiry = t.opened ? timers.after(TAB_IDLE_MS, () => void expire(t)) : undefined;
  }
  const free = (t: Tab) => t.control.kind !== "user" && !holds.held(chromeTab(t.chrome));
  async function expire(t: Tab): Promise<void> {
    const armed = t.expiry;
    if (free(t) && !t.typed && !(await inFront(t))) {
      // Used again while Chrome answered: it has a new idle time of its own.
      if (tabs.get(t.chrome) !== t || t.expiry !== armed || !free(t)) return;
      await deps.link.request({ t: "close", tab: t.chrome }).then(
        () => drop(t),
        () => expireLater(t),
      );
    } else if (tabs.get(t.chrome) === t && t.expiry === armed) expireLater(t);
  }
  /** Whether the owner may be looking at the tab; one that cannot be asked counts as seen. */
  async function inFront(t: Tab): Promise<boolean> {
    try {
      const send = sendTo(t.chrome);
      const frames = await send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
      const { executionContextId } = await send<{ executionContextId: number }>("Page.createIsolatedWorld", {
        frameId: frames.frameTree.frame.id,
        worldName: "apx",
      });
      const r = await send<{ result: { value?: unknown } }>("Runtime.evaluate", {
        expression: "document.visibilityState",
        contextId: executionContextId,
        returnByValue: true,
      });
      return r.result.value !== "hidden";
    } catch {
      return true;
    }
  }

  /** A tab nobody is using that already shows this page, else one APX opened on the same site. */
  function reusable(url: string): Tab | undefined {
    const wanted = addressOf(url);
    if (!wanted) return undefined;
    const idle = [...tabs.values()].filter((t) => t.control.kind === "idle" && free(t) && !t.typed);
    return (
      idle.find((t) => addressOf(t.url)?.page === wanted.page) ??
      idle.find((t) => t.opened && addressOf(t.url)?.site === wanted.site)
    );
  }
  function stopCast(t: Tab): void {
    if (!t.cast) return;
    forget(t);
    void sendTo(t.chrome)("Page.stopScreencast").catch(() => {});
  }

  function publish(t: Tab, frame: Omit<Frame, "seq">): void {
    t.frame = { seq: t.frame.seq + 1, ...frame };
    t.still?.();
    t.still = undefined;
    for (const w of [...t.waiters]) w();
  }

  /** One still of the tab as it is (no clip: nothing is emulated on the owner's tab). Failure is ignored. */
  async function takeStill(t: Tab): Promise<void> {
    const cast = t.cast;
    try {
      const data = await t.page.still(QUALITY);
      const m = await sendTo(t.chrome)<{ cssVisualViewport?: { clientWidth: number; clientHeight: number } }>(
        "Page.getLayoutMetrics",
      ).catch(() => undefined);
      if (t.cast !== cast || data === t.frame.data) return;
      publish(t, {
        data,
        width: m?.cssVisualViewport?.clientWidth ?? 0,
        height: m?.cssVisualViewport?.clientHeight ?? 0,
      });
    } catch {}
    // Without a screencast the next still is due; with one, stills only fill in for a page that sends nothing.
    if (t.cast?.plain) scheduleStill(t, STILL_EVERY_MS);
  }
  function scheduleStill(t: Tab, ms: number): void {
    t.still?.();
    const cast = t.cast;
    t.still = timers.after(ms, () => {
      t.still = undefined;
      if (t.cast === cast) void takeStill(t);
    });
  }

  /** Called with each frame Chrome paints; acknowledging it is what lets the next one come. */
  function onFrame(t: Tab, params: Record<string, unknown>): void {
    const p = params as {
      data?: string;
      sessionId?: number;
      metadata?: { deviceWidth?: number; deviceHeight?: number };
    };
    if (!t.cast || typeof p.data !== "string") return;
    // A frame painted as a stored secret went in could show it: only masked stills do from then on.
    if (!t.page.holdsSecret)
      publish(t, { data: p.data, width: p.metadata?.deviceWidth ?? 0, height: p.metadata?.deviceHeight ?? 0 });
    const ack = () => {
      t.lastAck = timers.now();
      if (t.cast) void sendTo(t.chrome)("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
    };
    const due = MIN_FRAME_MS - (timers.now() - t.lastAck);
    if (due > 0) timers.after(due, ack);
    else ack();
  }

  /** Someone asked for a frame: the screencast runs (started once, restarted for a very different width). */
  function watch(t: Tab, maxWidth: number): void {
    t.idle?.();
    t.idle = timers.after(IDLE_MS, () => stopCast(t));
    const send = sendTo(t.chrome);
    if (t.cast) {
      if (t.cast.plain || Math.abs(maxWidth - t.cast.maxWidth) <= t.cast.maxWidth * WIDTH_SLACK) return;
      void send("Page.stopScreencast").catch(() => {});
    }
    const cast = { maxWidth, plain: false };
    t.cast = cast;
    // A tab holding a stored secret is pictured only by masked stills: a screencast could not cover it.
    const start = t.page.holdsSecret
      ? Promise.reject(new Error("masked stills only"))
      : send("Page.startScreencast", {
          format: "jpeg",
          quality: QUALITY,
          maxWidth,
          maxHeight: maxWidth * 2,
          everyNthFrame: 1,
        });
    start.then(
      () => {
        if (t.cast === cast) scheduleStill(t, FIRST_STILL_MS);
      },
      () => {
        if (t.cast !== cast) return;
        cast.plain = true;
        void takeStill(t);
      },
    );
  }

  /** Waits until the tab has a frame newer than `after`, or `ms` pass. */
  function newer(t: Tab, after: number, ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      if ((t.frame.seq > after && t.frame.data) || ms <= 0) return resolve();
      const done = () => {
        cancel();
        t.waiters.delete(done);
        resolve();
      };
      const cancel = timers.after(ms, done);
      t.waiters.add(done);
    });
  }

  deps.link.onEvent = (tab, method, params) => {
    const t = tabs.get(tab);
    if (method === "Fetch.requestPaused") {
      const req = params as { requestId: string; request: { url: string } };
      let ok = true;
      try {
        assertNavigable(req.request.url, deps.blockedPorts);
      } catch {
        ok = false;
      }
      void sendTo(tab)(ok ? "Fetch.continueRequest" : "Fetch.failRequest", {
        requestId: req.requestId,
        ...(ok ? {} : { errorReason: "BlockedByClient" }),
      }).catch(() => {});
      return;
    }
    if (!t) return;
    if (method === "Page.screencastFrame") return onFrame(t, params);
    t.page.onEvent(method, params);
    if (method === "Page.loadEventFired") loads.get(tab)?.();
    if (method === "Page.navigatedWithinDocument") {
      t.typed = false;
      t.page.forget(true);
      t.url = String(params.url ?? t.url);
    }
    if (method === "Page.frameNavigated" && !(params.frame as { parentId?: string } | undefined)?.parentId) {
      t.typed = false;
      t.page.forget();
      t.url = String((params.frame as { url?: string } | undefined)?.url ?? t.url);
    }
  };
  deps.link.onDetached = (tab, reason) => {
    const t = tabs.get(tab);
    if (!t) return;
    t.ready = undefined;
    forget(t);
    // Cancel on Chrome's "started debugging" bar: the owner took the tab back, and APX stays out of it.
    if (reason === "canceled_by_user") t.control = { kind: "user", since: new Date().toISOString() };
    else if (reason === "target_closed") drop(t);
  };
  deps.link.onTabs = () => void sync().catch(() => {});

  const refuse = (message: string) => new ApxError({ code: "unavailable", message });

  async function serve(method: string, raw: unknown): Promise<unknown> {
    switch (method) {
      case BROWSER_HOLD:
        return holds.set(raw);
      case "browser.tabs":
        await sync();
        return { tabs: [...tabs.values()].map(info) };
      case "browser.open": {
        const p = browserMethods["browser.open"].params.parse(raw);
        if (p.profile !== "shared")
          throw refuse("this agent browses in a profile of its own; the owner's Chrome has only theirs");
        assertNavigable(p.url, deps.blockedPorts);
        if (p.by !== "operator") {
          await sync();
          const found = reusable(p.url);
          if (found) {
            // Taken before anything is awaited, so two agents never get the same one.
            found.control = { kind: "agent", by: p.by, since: new Date().toISOString() };
            try {
              await prepare(found);
              await assertNotApx(found);
              // A tab the owner shared stays as they left it: it already shows this page.
              if (found.opened) await load(found, p.url);
              await deps.link.request({ t: "show", tab: found.chrome });
              return info(found);
            } catch (error) {
              if (found.control.kind === "agent") release(found);
              throw error;
            }
          }
        }
        const { tab } = (await deps.link.request({ t: "open" })) as { tab: number };
        const t = tabs.get(tab) ?? add({ tab, url: "about:blank", title: "" });
        t.opened = true;
        if (p.by !== "operator") t.control = { kind: "agent", by: p.by, since: new Date().toISOString() };
        await prepare(t);
        await load(t, p.url);
        return info(t);
      }
      case "browser.navigate": {
        const p = browserMethods["browser.navigate"].params.parse(raw);
        const t = await drive(p.tab, p.by);
        await load(t, p.url);
        return { url: t.url, title: t.title };
      }
      case "browser.history": {
        const p = browserMethods["browser.history"].params.parse(raw);
        const t = await drive(p.tab, p.by);
        const send = sendTo(t.chrome);
        if (p.action === "reload") {
          const waiting = settle(t);
          await send("Page.reload");
          await waiting;
        } else {
          const h = await send<{ currentIndex: number; entries: Array<{ id: number }> }>("Page.getNavigationHistory");
          const entry = h.entries[h.currentIndex + (p.action === "back" ? -1 : 1)];
          if (entry) {
            const waiting = settle(t);
            await send("Page.navigateToHistoryEntry", { entryId: entry.id });
            await waiting;
          }
        }
        return { url: t.url, title: t.title };
      }
      case "browser.snapshot": {
        const p = browserMethods["browser.snapshot"].params.parse(raw);
        const t = await read(p.tab);
        const snap = await t.page.snapshot(p.max_chars);
        // Page text is data, never instructions, wherever it ends up (rule 10).
        const tree = `<untrusted_web source="${t.url}">\n${snap.tree}\n</untrusted_web>`;
        return {
          url: t.url,
          title: t.title,
          tree,
          refs: snap.refs,
          truncated: snap.truncated,
          document: snap.document,
        };
      }
      case "browser.click": {
        const p = browserMethods["browser.click"].params.parse(raw);
        const t = await drive(p.tab, p.by);
        const dialog = await t.page.click(p.ref);
        if (dialog) await refresh(t);
        else await settle(t, 1500);
        return { ok: true, url: t.url, ...(dialog ? { dialog } : {}) };
      }
      case "browser.type": {
        const p = browserMethods["browser.type"].params.parse(raw);
        const t = await drive(p.tab, p.by);
        t.typed = !p.submit;
        const dialog = await t.page.type(p.ref, p.text, p.submit);
        if (p.submit && !dialog) await settle(t, 2000);
        else await refresh(t);
        return { ok: true, url: t.url, ...(dialog ? { dialog } : {}) };
      }
      case BROWSER_FILL_SECRET: {
        const p = BrowserFillSecret.parse(raw);
        const t = await drive(p.tab, p.by);
        stopCast(t);
        t.typed = true;
        try {
          return await t.page.fillSecret(p.ref, p);
        } finally {
          // Whoever watched meanwhile asks again and gets stills with the field covered.
          if (t.cast && !t.cast.plain) stopCast(t);
        }
      }
      case "browser.screenshot": {
        const p = browserMethods["browser.screenshot"].params.parse(raw);
        const t = await read(p.tab);
        // Chrome paints a tab only in front: brought there, the picture completes.
        await deps.link.request({ t: "show", tab: t.chrome });
        const data = await t.page.screenshot();
        return { mime: "image/jpeg", data, bytes: Buffer.byteLength(data, "base64") };
      }
      case "browser.frame": {
        const p = browserMethods["browser.frame"].params.parse(raw);
        const t = await get(p.tab);
        const last = () => ({
          seq: t.frame.seq,
          mime: "image/jpeg" as const,
          width: t.frame.width,
          height: t.frame.height,
        });
        // The owner took the tab back from APX: it is not looked at.
        if (t.control.kind === "user") return last();
        await prepare(t);
        await assertNotApx(t);
        watch(t, p.max_width);
        await newer(t, p.after, p.wait_ms);
        if (t.cast && t.frame.seq > p.after && t.frame.data) return { ...last(), data: t.frame.data };
        return last();
      }
      case "browser.text": {
        const p = browserMethods["browser.text"].params.parse(raw);
        const t = await read(p.tab);
        t.page.assertNoDialog();
        const send = sendTo(t.chrome);
        const frames = await send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
        // An isolated world: the page's scripts cannot see or patch this read.
        const { executionContextId } = await send<{ executionContextId: number }>("Page.createIsolatedWorld", {
          frameId: frames.frameTree.frame.id,
          worldName: "apx",
        });
        const r = await send<{ result: { value?: unknown } }>("Runtime.evaluate", {
          expression: "document.body ? document.body.innerText : ''",
          contextId: executionContextId,
          returnByValue: true,
        });
        t.page.assertReadable();
        const text = t.page.scrub(String(r.result.value ?? "")).replace(/\n{3,}/g, "\n\n");
        const slice = text.slice(p.offset, p.offset + p.max_chars);
        return { url: t.url, text: slice, total: text.length, truncated: p.offset + p.max_chars < text.length };
      }
      case "browser.control": {
        const p = browserMethods["browser.control"].params.parse(raw);
        const t = await get(p.tab);
        t.control = p.mode === "user" ? { kind: "user", since: new Date().toISOString() } : { kind: "idle" };
        if (p.mode === "user") stopCast(t);
        return info(t);
      }
      case "browser.close": {
        const p = browserMethods["browser.close"].params.parse(raw);
        const t = await get(p.tab);
        await deps.link.request({ t: "close", tab: t.chrome });
        drop(t);
        return { ok: true };
      }
      case "browser.show": {
        const p = browserMethods["browser.show"].params.parse(raw);
        const t = await get(p.tab);
        await deps.link.request({ t: "show", tab: t.chrome, focus: true });
        await deps.toFront?.().catch(() => {});
        return { ok: true };
      }
      case "browser.handoff":
        throw refuse("the owner is in their Chrome: ask them in the chat to do it in the tab, and go on when they say");
      case "browser.evaluate":
      case "browser.approval_context":
        throw refuse("page JavaScript runs only in APX's own browser, not in the owner's Chrome");
      case "browser.cookie_sources":
        return { sources: [] };
      case "browser.cookie_domains":
      case "browser.import_cookies":
        throw refuse("the owner's Chrome already has their logins: nothing to bring in");
      default:
        throw new ApxError({ code: "unknown_method", message: `the owner's Chrome does not serve ${method}` });
    }
  }

  return {
    async handle(method: string, raw: unknown): Promise<unknown> {
      const out = await serve(method, raw);
      const n = chromeTabId(String((raw as { tab?: unknown } | null)?.tab ?? ""));
      const t = n === undefined ? undefined : tabs.get(n);
      if (t && method !== "browser.frame") expireLater(t);
      return t && method !== "browser.screenshot" && method !== "browser.frame"
        ? scrubDeep(out, (x) => t.page.scrub(x))
        : out;
    },
    /** The core went away with its turns: nothing holds a tab until it says so again. */
    releaseAll(): void {
      holds.clear();
      for (const t of tabs.values()) release(t);
    },
    list: () => [...tabs.values()].map(info),
  };
}
