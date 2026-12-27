// Owns the tabs. Executes browser.* for the core and for the user's own chrome (URL bar, take control).
// The node re-checks control on every agent call: it never trusts that the core already did.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  BROWSER_FILL_SECRET,
  BROWSER_HOLD,
  BrowserFillSecret,
  type BrowserProfile,
  browserMethods,
  createTabHolds,
  type TabControl,
  type TabInfo,
} from "@apx/protocol";
import { assertNavigable as checkNavigable, scrubDeep } from "@apx/protocol/cdp";
import { ApxError } from "@apx/protocol/client";
import { createLiveTab, type LiveTab } from "@apx/protocol/live-tab";
import { type Session, session, type WebContents, WebContentsView } from "electron";
import type { ProcessOwner } from "../memory.ts";
import { CdpTab } from "./cdp.ts";
import { discoverSources, importCookies, listDomains } from "./cookies.ts";
import { type IdleCandidate, idleTabs, longestIdle } from "./idle.ts";

type Tab = {
  id: string;
  profile: BrowserProfile;
  view: WebContentsView;
  wc: WebContents;
  session: Session;
  cleanup?: Promise<void>;
  cdp: CdpTab;
  control: TabControl;
  /** The owner watching and driving it from another screen, made the first time they do. */
  live?: LiveTab;
  /** Last time an agent or the owner did something with it (idle tabs close: see idle.ts). */
  used: number;
};

const MAX_TABS = 8;
/** JPEG quality of the pictures another screen watches a tab by. */
const LIVE_QUALITY = 60;
const NAV_TIMEOUT_MS = 8_000;

function partitionFor(profile: BrowserProfile, seq: number): string {
  if (profile === "shared") return "persist:apx-shared";
  if (profile === "incognito") return `apx-incog-${seq}`; // no "persist:" → memory only
  return `persist:apx-agent-${profile.slice("agent:".length)}`;
}

let blockedPorts = new Set<string>();

/** APX's own core and panel must never load inside a tab: a driven tab would hold the owner's controls. */
export function blockAppOrigins(urls: string[]): void {
  blockedPorts = new Set(urls.map((u) => new URL(u).port || "80"));
}

const assertNavigable = (url: string): void => checkNavigable(url, blockedPorts);

export class BrowserHost extends EventEmitter<{ changed: [] }> {
  #tabs = new Map<string, Tab>();
  #active: string | undefined;
  #seq = 0;
  #configured = new WeakSet<Session>();
  #handoffs = new Map<string, (ok: boolean) => void>();
  /** Calls running on each tab. */
  #busy = new Map<string, number>();
  /** The tabs the core's running turns hold (browser.hold); a tab whose agent's turn ended is free again. */
  #holds = createTabHolds((id) => {
    const tab = this.#tabs.get(id);
    if (tab?.control.kind !== "agent") return;
    tab.control = { kind: "idle" };
    this.emit("changed");
  });
  /** Called when a tab needs the human (handoff): the window should come forward and notify. */
  onAttention: (message: string) => void = () => {};
  /** Called whenever the visible tab changes, so the window can lay it out. */
  onShow: (view: WebContentsView | undefined) => void = () => {};

  get active(): string | undefined {
    return this.#active;
  }

  async frame(id: string): Promise<string | null> {
    const tab = this.#tabs.get(id);
    if (!tab || tab.wc.isDestroyed()) return null;
    const epoch = tab.cdp.consentEpoch;
    try {
      const data = await tab.cdp.still();
      return this.#tabs.get(id) !== tab || tab.wc.isDestroyed() || tab.cdp.consentEpoch !== epoch || !data
        ? null
        : `data:image/jpeg;base64,${data}`;
    } catch {
      return null;
    }
  }

  info(tab: Tab): TabInfo {
    const wc = tab.wc;
    return {
      tab: tab.id,
      // A page may carry a filled value on into its address or title (a form sent by GET).
      url: tab.cdp.scrub(wc.getURL()),
      title: tab.cdp.scrub(wc.getTitle()),
      profile: tab.profile,
      control: tab.control,
      consent_epoch: tab.cdp.consentEpoch,
      // Live only in the owner's hand: a picture taken meanwhile would get in the way of the agent's own.
      ...(this.#human(tab) ? { live: true as const } : {}),
    };
  }

  viewFor(id: string): WebContentsView | undefined {
    const tab = this.#tabs.get(id);
    return tab?.view.webContents?.isDestroyed() === false ? tab.view : undefined;
  }

  list(): TabInfo[] {
    return [...this.#tabs.values()].filter((t) => !t.wc.isDestroyed()).map((t) => this.info(t));
  }

  /** Executes a browser.* request coming from the core. Params are re-validated: the node trusts nobody. */
  async handle(method: string, raw: unknown): Promise<unknown> {
    if (method === BROWSER_HOLD) return this.#holds.set(raw);
    const id = (raw as { tab?: unknown } | null)?.tab;
    if (typeof id !== "string") return this.#run(method, raw);
    // The tab is locked while the call runs: closing it for being idle would pull the page from under the agent.
    this.#busy.set(id, (this.#busy.get(id) ?? 0) + 1);
    try {
      const out = await this.#run(method, raw);
      const tab = this.#tabs.get(id);
      return tab && method !== "browser.screenshot" && method !== "browser.frame"
        ? scrubDeep(out, (t) => tab.cdp.scrub(t))
        : out;
    } finally {
      const left = (this.#busy.get(id) ?? 1) - 1;
      if (left > 0) this.#busy.set(id, left);
      else this.#busy.delete(id);
      const tab = this.#tabs.get(id);
      if (tab) tab.used = Date.now();
    }
  }

  async #run(method: string, raw: unknown): Promise<unknown> {
    switch (method) {
      case "browser.tabs":
        return { tabs: this.list() };
      case "browser.open": {
        const p = browserMethods["browser.open"].params.parse(raw);
        // A tab the human opens from the panel is nobody's until an agent picks it up.
        const control: TabControl =
          p.by === "operator" ? { kind: "idle" } : { kind: "agent", by: p.by, since: new Date().toISOString() };
        const tab = await this.open(p.url, p.profile, control);
        return this.info(tab);
      }
      case "browser.navigate": {
        const p = browserMethods["browser.navigate"].params.parse(raw);
        const tab = p.by === "operator" ? this.#get(p.tab) : this.#drive(p.tab, p.by);
        await this.#load(tab, p.url);
        return { url: tab.wc.getURL(), title: tab.wc.getTitle() };
      }
      case "browser.history": {
        const p = browserMethods["browser.history"].params.parse(raw);
        // The human's own toolbar calls as "operator" and must not take the tab over as an agent.
        const tab = p.by === "operator" ? this.#get(p.tab) : this.#drive(p.tab, p.by);
        const nav = tab.wc.navigationHistory;
        if (p.action === "back" && nav.canGoBack()) nav.goBack();
        else if (p.action === "forward" && nav.canGoForward()) nav.goForward();
        else if (p.action === "reload") tab.wc.reload();
        await this.#settle(tab);
        return { url: tab.wc.getURL(), title: tab.wc.getTitle() };
      }
      case "browser.snapshot": {
        const p = browserMethods["browser.snapshot"].params.parse(raw);
        const tab = this.#readable(p.tab);
        const wc = tab.wc;
        const snap = await tab.cdp.snapshot(p.max_chars);
        // Page text is data, never instructions, wherever it ends up (rule 10).
        const tree = `<untrusted_web source="${wc.getURL()}">\n${snap.tree}\n</untrusted_web>`;
        return {
          url: wc.getURL(),
          title: wc.getTitle(),
          tree,
          refs: snap.refs,
          truncated: snap.truncated,
          document: snap.document,
        };
      }
      case "browser.click": {
        const p = browserMethods["browser.click"].params.parse(raw);
        const tab = this.#drive(p.tab, p.by);
        const dialog = await tab.cdp.click(p.ref);
        if (!dialog) await this.#settle(tab);
        return { ok: true, url: tab.wc.getURL(), ...(dialog ? { dialog } : {}) };
      }
      case "browser.type": {
        const p = browserMethods["browser.type"].params.parse(raw);
        const tab = this.#drive(p.tab, p.by);
        // The node itself checks the page is one this computer serves, at the moment it types (DECISIONS.md#d-212).
        const dialog = await tab.cdp.type(p.ref, p.text, p.submit, p.local_only ? blockedPorts : undefined, p.upload);
        if (p.submit && !dialog) await this.#settle(tab);
        return { ok: true, url: tab.wc.getURL(), ...(dialog ? { dialog } : {}) };
      }
      case BROWSER_FILL_SECRET: {
        const p = BrowserFillSecret.parse(raw);
        const tab = this.#drive(p.tab, p.by);
        return tab.cdp.fillSecret(p.ref, p);
      }
      case "browser.approval_context": {
        const p = browserMethods["browser.approval_context"].params.parse(raw);
        return this.#readable(p.tab).cdp.approvalContext(p.origin, p.document);
      }
      case "browser.evaluate": {
        const p = browserMethods["browser.evaluate"].params.parse(raw);
        const tab = this.#drive(p.tab, p.by);
        const result = await tab.cdp.evaluate(p.script, p.origin, p.document, p.epoch);
        return { url: tab.wc.getURL(), ...result };
      }
      case "browser.screenshot": {
        const p = browserMethods["browser.screenshot"].params.parse(raw);
        const jpeg = await this.#get(p.tab).cdp.screenshot();
        return { mime: "image/jpeg", data: jpeg.toString("base64"), bytes: jpeg.length };
      }
      case "browser.frame": {
        const p = browserMethods["browser.frame"].params.parse(raw);
        const tab = this.#get(p.tab);
        const fit = this.#human(tab) ? p.fit : undefined;
        // Only the active tab is laid out, so only it paints.
        if (this.#human(tab) && this.#active !== tab.id) this.select(tab.id);
        return { mime: "image/jpeg", ...(await this.#live(tab).frame(p.after, p.max_width, p.wait_ms, fit)) };
      }
      case "browser.input": {
        const p = browserMethods["browser.input"].params.parse(raw);
        const tab = this.#get(p.tab);
        if (!this.#human(tab))
          throw new ApxError({ code: "conflict", message: "take control of the tab first, then click and type" });
        await this.#live(tab).input(p.events);
        return { ok: true };
      }
      case "browser.inspect": {
        const p = browserMethods["browser.inspect"].params.parse(raw);
        return { element: await this.#get(p.tab).cdp.inspect(p.x, p.y) };
      }
      case "browser.edit_elements": {
        const p = browserMethods["browser.edit_elements"].params.parse(raw);
        return { elements: await this.#get(p.tab).cdp.editElements() };
      }
      case "browser.preview_edits": {
        const p = browserMethods["browser.preview_edits"].params.parse(raw);
        const tab = this.#get(p.tab);
        // Changing the page under an agent would hand it a page its own code never made.
        if (tab.control.kind === "agent")
          throw new ApxError({ code: "paused_by_user", message: `tab ${p.tab} is in use by ${tab.control.by}` });
        return tab.cdp.previewEdits(p.edits);
      }
      case "browser.text": {
        const p = browserMethods["browser.text"].params.parse(raw);
        const tab = this.#readable(p.tab);
        tab.cdp.assertNoDialog();
        const wc = tab.wc;
        // Isolated world: the page's scripts cannot see or patch this read.
        // Resolves to the script's value (a string), not to an array of results.
        const full = (await wc.executeJavaScriptInIsolatedWorld(999, [
          { code: "document.body ? document.body.innerText : ''" },
        ])) as unknown;
        const text = tab.cdp.readable(String(full ?? "")).replace(/\n{3,}/g, "\n\n");
        const slice = text.slice(p.offset, p.offset + p.max_chars);
        return { url: wc.getURL(), text: slice, total: text.length, truncated: p.offset + p.max_chars < text.length };
      }
      case "browser.control": {
        const p = browserMethods["browser.control"].params.parse(raw);
        if (p.mode === "user") this.takeControl(p.tab);
        else this.giveBack(p.tab, p.mode === "done");
        // Let a resumed handoff settle its new control state before reporting it.
        await new Promise((r) => setImmediate(r));
        return this.info(this.#get(p.tab));
      }
      case "browser.handoff": {
        const p = browserMethods["browser.handoff"].params.parse(raw);
        const tab = this.#get(p.tab);
        if (tab.control.kind === "handoff" || this.#handoffs.has(tab.id)) {
          throw new ApxError({ code: "paused_by_user", message: "this tab is already waiting for the human" });
        }
        tab.control = { kind: "handoff", by: p.by, reason: p.reason, since: new Date().toISOString() };
        this.select(tab.id);
        this.onAttention(`${p.by} necesita que ${p.reason}`);
        this.emit("changed");
        const resolved = await new Promise<boolean>((resolve) => {
          const waiter = (ok: boolean) => {
            clearTimeout(timer);
            if (this.#handoffs.get(tab.id) === waiter) this.#handoffs.delete(tab.id);
            resolve(ok);
          };
          const timer = setTimeout(() => waiter(false), p.timeout_s * 1000);
          this.#handoffs.set(tab.id, waiter);
        });
        if (!this.#tabs.has(tab.id)) return { resolved: false, url: "", title: "" };
        tab.control = resolved ? { kind: "agent", by: p.by, since: new Date().toISOString() } : { kind: "idle" };
        this.emit("changed");
        return { resolved, url: tab.wc.getURL(), title: tab.wc.getTitle() };
      }
      case "browser.cookie_sources":
        return {
          sources: discoverSources().map(({ id, browser, profile, family }) => ({ id, browser, profile, family })),
        };
      case "browser.cookie_domains": {
        const p = browserMethods["browser.cookie_domains"].params.parse(raw);
        return { domains: (await listDomains(this.#source(p.source), p.filter)).slice(0, 200) };
      }
      case "browser.import_cookies": {
        const p = browserMethods["browser.import_cookies"].params.parse(raw);
        const ses = session.fromPartition(partitionFor(p.profile, 0));
        this.#configure(ses);
        return importCookies(this.#source(p.source), p.domains, ses);
      }
      case "browser.close": {
        const p = browserMethods["browser.close"].params.parse(raw);
        await this.close(p.tab);
        return { ok: true };
      }
      default:
        throw new ApxError({ code: "unknown_method", message: `browser node does not serve ${method}` });
    }
  }

  async open(url: string, profile: BrowserProfile, control: TabControl): Promise<Tab> {
    assertNavigable(url);
    if (this.#tabs.size >= MAX_TABS) {
      const free = longestIdle(this.#candidates(), (id) => id === this.#active);
      if (free) await this.close(free).catch(() => {});
    }
    if (this.#tabs.size >= MAX_TABS)
      throw new ApxError({
        code: "unavailable",
        message: `all ${MAX_TABS} tabs of APX's browser are in use: try again when one is free, or ask the owner to close one`,
      });
    const id = `t${randomUUID()}`;
    const ses = session.fromPartition(partitionFor(profile, ++this.#seq));
    this.#configure(ses);
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    const wc = view.webContents;
    // Popups stay in the same tab and keep the same owner/profile.
    wc.setWindowOpenHandler(({ url: next }) => {
      try {
        assertNavigable(next);
        void wc.loadURL(next);
      } catch {}
      return { action: "deny" };
    });
    // Same guard for clicks, redirects and subframes: a redirect must not reach what a direct load cannot.
    const guard = (e: { preventDefault(): void }, next: string) => {
      try {
        assertNavigable(next);
      } catch {
        e.preventDefault();
      }
    };
    wc.on("will-navigate", (e) => guard(e, e.url));
    wc.on("will-redirect", (e) => guard(e, e.url));
    wc.on("will-frame-navigate", (e) => guard(e, e.url));
    // The owner clicking or typing in a page an agent drives takes it over; the agent's own calls (busy) do not.
    const touched = () => {
      if (this.#tabs.get(id)?.control.kind === "agent" && !this.#busy.has(id)) this.takeControl(id);
    };
    wc.on("before-input-event", (_e, input) => input.type === "keyDown" && touched());
    wc.on("before-mouse-event", (_e, mouse) => mouse.type === "mouseDown" && touched());
    const cdp = new CdpTab(wc);
    const tab: Tab = { id, profile, view, wc, session: wc.session, cdp, control, used: Date.now() };
    const changed = () => {
      if (this.#tabs.get(id) !== tab) return;
      if (wc.isDestroyed()) this.#remove(tab);
      else this.emit("changed");
    };
    for (const ev of ["page-title-updated", "did-stop-loading"] as const) {
      wc.on(ev as "did-stop-loading", changed);
    }
    cdp.onInvalidate = changed;
    wc.once("destroyed", () => this.#remove(tab));
    this.#tabs.set(id, tab);
    this.select(id);
    await this.#load(tab, url);
    // CDP domains only answer once the tab has a renderer. See HISTORY.md#cdp-attach-after-load
    await cdp.attach();
    return tab;
  }

  select(id: string): void {
    const tab = this.#get(id);
    this.#active = id;
    this.onShow(tab.view);
    this.emit("changed");
  }

  async close(id: string): Promise<void> {
    const tab = this.#get(id);
    // Detach the tab before native close can synchronously invalidate CDP or reenter layout.
    this.#remove(tab);
    if (!tab.wc.isDestroyed()) tab.wc.close();
    await tab.cleanup;
  }

  #remove(tab: Tab): void {
    if (this.#tabs.get(tab.id) !== tab) return;
    this.#tabs.delete(tab.id);
    tab.live?.stop();
    if (tab.profile === "incognito") {
      // In-memory partitions outlive destroyed contents; all retirement paths share one cleanup.
      tab.cleanup = Promise.resolve().then(async () => {
        await Promise.all([tab.session.clearStorageData(), tab.session.clearCache()]);
      });
      void tab.cleanup.catch((error: unknown) => console.warn("Could not clear private browsing data", error));
    }
    const active = this.#active === tab.id;
    if (active) this.#active = [...this.#tabs.values()].filter((t) => !t.wc.isDestroyed()).at(-1)?.id;
    this.#handoffs.get(tab.id)?.(false);
    if (active) this.onShow(this.#active ? this.#tabs.get(this.#active)?.view : undefined);
    this.emit("changed");
  }

  #human(tab: Tab): boolean {
    return tab.control.kind === "user" || tab.control.kind === "handoff" || this.#handoffs.has(tab.id);
  }

  #live(tab: Tab): LiveTab {
    if (!tab.live) {
      const { cdp } = tab;
      // A page that is not the focused window's drops what is typed into it otherwise.
      void cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
      tab.live = createLiveTab((method, params) => cdp.send(method, params), {
        commandModifier: process.platform === "darwin" ? 4 : 2,
        picture: () => cdp.still(LIVE_QUALITY),
      });
    }
    return tab.live;
  }

  /** The human takes the wheel: every agent call on this tab now fails with paused_by_user. */
  takeControl(id: string): void {
    this.#get(id).control = { kind: "user", since: new Date().toISOString() };
    this.emit("changed");
  }

  /** `done` finishes a pending handoff (the agent resumes); `idle` ends it as not done. */
  giveBack(id: string, done = false): void {
    const tab = this.#get(id);
    void tab.live?.unfit();
    const waiter = this.#handoffs.get(id);
    if (waiter) {
      waiter(done);
      return;
    }
    tab.control = { kind: "idle" };
    this.emit("changed");
  }

  async userNavigate(id: string, url: string): Promise<void> {
    const tab = this.#get(id);
    await this.#load(tab, /^https?:\/\//.test(url) ? url : `https://${url}`);
  }

  #source(id: string) {
    const src = discoverSources().find((s) => s.id === id);
    if (!src) throw new ApxError({ code: "bad_request", message: `unknown cookie source ${id}` });
    return src;
  }

  /** Reading page content while the human has the tab could expose what they type (codes, card data). */
  #readable(id: string): Tab {
    const tab = this.#get(id);
    if (tab.control.kind === "user" || tab.control.kind === "handoff") {
      throw new ApxError({ code: "paused_by_user", message: "the human has this tab right now; wait for them" });
    }
    return tab;
  }

  #get(id: string): Tab {
    const tab = this.#tabs.get(id);
    if (!tab || tab.wc.isDestroyed()) throw new ApxError({ code: "bad_request", message: `unknown tab ${id}` });
    tab.used = Date.now();
    return tab;
  }

  #candidates(): IdleCandidate[] {
    return [...this.#tabs.values()].map((t) => ({
      id: t.id,
      used: t.used,
      locked:
        this.#busy.has(t.id) ||
        this.#holds.held(t.id) ||
        t.control.kind === "user" ||
        t.control.kind === "handoff" ||
        this.#handoffs.has(t.id),
    }));
  }

  /** Closes the tabs off screen that nobody used for a while and that are not locked; returns how many. */
  async closeIdle(onScreen: (view: WebContentsView) => boolean, now = Date.now()): Promise<number> {
    // The time off screen counts from when the page left it.
    for (const t of this.#tabs.values()) if (onScreen(t.view)) t.used = now;
    const ids = idleTabs(this.#candidates(), now, (id) => {
      const t = this.#tabs.get(id);
      return Boolean(t && onScreen(t.view));
    });
    for (const id of ids) await this.close(id).catch(() => {});
    return ids.length;
  }

  /** The link to the core dropped: its turns' holds go too (a core that comes back tells them again). */
  dropHolds(): void {
    this.#holds.clear();
  }

  /** Each tab's renderer process and its site, for the memory report. */
  processOwners(): Map<number, ProcessOwner> {
    const out = new Map<number, ProcessOwner>();
    for (const t of this.#tabs.values()) {
      const wc = t.wc;
      if (wc.isDestroyed()) continue;
      let site = "";
      try {
        site = new URL(wc.getURL()).hostname;
      } catch {}
      out.set(wc.getOSProcessId(), { kind: "tab", ...(site ? { site } : {}) });
    }
    return out;
  }

  #drive(id: string, by: string): Tab {
    const tab = this.#get(id);
    if (tab.control.kind === "user" || tab.control.kind === "handoff") {
      throw new ApxError({ code: "paused_by_user", message: "the human has this tab right now; wait or ask them" });
    }
    if (tab.control.kind !== "agent" || tab.control.by !== by) {
      tab.control = { kind: "agent", by, since: new Date().toISOString() };
      this.emit("changed");
    }
    return tab;
  }

  /** Resolves at dom-ready (usable page), not at full load: ads and trackers must not hold the agent hostage. */
  async #load(tab: Tab, url: string): Promise<void> {
    assertNavigable(url);
    const wc = tab.wc;
    const ready = new Promise<void>((resolve) => {
      const done = () => {
        wc.off("dom-ready", done);
        wc.off("did-fail-load", done);
        resolve();
      };
      wc.on("dom-ready", done);
      wc.on("did-fail-load", done);
    });
    // Redirects reject loadURL with ERR_ABORTED although the page loads: not an error for us.
    wc.loadURL(url).catch(() => {});
    await Promise.race([ready, new Promise<void>((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS))]);
  }

  /** After an action that may navigate: give it a beat, then wait for loading to stop (bounded). */
  async #settle(tab: Tab): Promise<void> {
    await new Promise((r) => setTimeout(r, 250));
    const wc = tab.wc;
    if (!wc.isLoading()) return;
    await Promise.race([
      new Promise<void>((resolve) => wc.once("did-stop-loading", () => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS)),
    ]);
  }

  #configure(ses: Session): void {
    if (this.#configured.has(ses)) return;
    this.#configured.add(ses);
    // No user-agent override: a Chrome claim the page can see through gets Cloudflare's pass refused.
    // See HISTORY.md#tab-user-agent
    // Camera, mic, geolocation, notifications, clipboard-read: denied unless a later UI grants them.
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    // Leave downloads to Electron's native save dialog. Setting a save path would bypass it.
  }
}
