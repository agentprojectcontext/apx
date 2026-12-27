// Browser tools: the agent drives the embedded browser through the desktop node, in its own profile and tabs.
// Every call goes through the router (browser.* methods), the same door the panel uses.
import fs from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { BROWSER_CAP, BROWSER_REF, type BrowserDialog, chromeTabId, type Part, type TabInfo } from "@apx/protocol";
import { servedHere } from "@apx/protocol/browser-urls";
import { z } from "zod";
import { markOwnerSessions, profileOf } from "../domain/browser-sessions.ts";
import { HELD_ANSWER } from "../domain/inputs.ts";
import type { Store } from "../domain/store.ts";
import { tabRequest } from "../engine/inputs.ts";
import { expandHome } from "../paths.ts";
import { pruneUploads, saveUpload } from "../services/uploads.ts";
import type { SignIn } from "../sign-in.ts";
import { browserDoTool } from "./browser-do.ts";
import { browserEvaluateTool } from "./browser-evaluate.ts";
import { browserSignInTool } from "./browser-sign-in.ts";
import { folderAccess } from "./folders.ts";
import { cap, untrusted } from "./result.ts";
import { defineTool, type ScopedThread, type Tool, type ToolContext } from "./types.ts";
import { urlConfirm } from "./web.ts";

/** The longest the browser itself keeps a tab for the owner; its card outlives it. */
const HANDOFF_S = 900;
const SNAPSHOT_NAME = "browser-snapshot.jpg";
/** Tab pictures a chat keeps: a model call carries the newest 4 images (providers/llm.ts), older ones are dropped. */
const SNAPSHOTS_KEPT = 4;
/** Cards remembered for their last picture: one per turn and tab, the oldest forgotten first. */
const CARDS_KEPT = 64;
/** Messages back a chat's own tab is looked for: past them a new tab opens. */
const CHAT_TAB_LOOKBACK = 40;

const profileFor = profileOf;

const host = (url: unknown) => {
  try {
    return new URL(String(url)).host;
  } catch {
    return String(url);
  }
};

const tabArg = z.string().min(1).describe("tab id");
const refArg = z.string().regex(BROWSER_REF).describe("ref like e12, from the last snapshot");

/** What the agent is told when its action opened a dialog the page now waits on. */
const opened = (dialog: BrowserDialog | undefined) =>
  dialog ? ` It opened a ${dialog} dialog the page waits on: browser_snapshot shows it with refs to answer.` : "";

/**
 * A file the agent may attach to a page: a full path to a file it may read (its folder, its temp folder), on this
 * computer. Anything else is typed as text; a file field then says what it needs.
 */
function attachableIn(store: Store, home: string, vm: { hasThread(id: string): boolean } | undefined) {
  return (text: string, thread: ScopedThread): string | undefined => {
    const want = expandHome(text.trim(), home);
    if (!path.isAbsolute(want) || /[\n\r]/.test(want) || vm?.hasThread(thread.id)) return undefined;
    const r = folderAccess(store, home, thread, want);
    if ("refused" in r) return undefined;
    return fs.statSync(r.at, { throwIfNoEntry: false })?.isFile() ? r.at : undefined;
  };
}

export function browserTools(
  store: Store,
  home: string,
  /** APX's own ports: typing there acts as the owner, so it never runs unasked. */
  appPorts: () => ReadonlySet<string>,
  vm?: { hasThread(id: string): boolean },
  signIn?: SignIn,
): Tool[] {
  type BrowserPart = Extract<Part, { type: "browser" }>;
  /** Each turn's card per tab, with the last picture the agent took: a card is rewritten whole, it stays on it. */
  const cards = new Map<string, { part?: BrowserPart; shot?: BrowserPart["shot"] }>();
  const cardOf = (ctx: ToolContext, tab: string) => {
    const key = `${ctx.run.id}:${tab}`;
    let c = cards.get(key);
    if (!c) {
      c = {};
      cards.set(key, c);
      for (const old of cards.keys()) if (cards.size > CARDS_KEPT) cards.delete(old);
    }
    return c;
  };
  const show = (ctx: ToolContext, tab: string, part: BrowserPart) => {
    const c = cardOf(ctx, tab);
    c.part = part;
    ctx.upsertPart((p) => p.type === "browser" && p.tab === tab, c.shot ? { ...part, shot: c.shot } : part);
  };

  /** The model looks at the tab itself: the tree alone misses images, charts and slides. */
  const look = async (ctx: ToolContext, tab: string, title: string) => {
    if (!ctx.see) return;
    const shot = await ctx.call("browser.screenshot", { tab }).catch(() => undefined);
    if (!shot) return;
    // A picture that cannot be kept (too big, empty, not the image it claims) leaves the tree alone.
    let m: { id: string; mime: string };
    try {
      m = saveUpload(home, store, {
        name: SNAPSHOT_NAME,
        mime: shot.mime,
        bytes: Buffer.from(shot.data, "base64"),
        thread: ctx.thread.id,
      });
    } catch {
      return;
    }
    pruneUploads(store, ctx.thread.id, SNAPSHOT_NAME, SNAPSHOTS_KEPT);
    ctx.see({ media_id: m.id, mime: m.mime });
    // The owner sees on the tab's card what the agent looked at.
    const c = cardOf(ctx, tab);
    // The chat keeps only its newest pictures (pruned above): the card shows its last one while it is still there.
    const last = { media_id: m.id, title: title.slice(0, 300) };
    c.shot = store.media.get(last.media_id) ? last : undefined;
    if (c.part) show(ctx, tab, c.part);
  };
  const card = async (ctx: ToolContext, tab: string, state: "agent" | "handoff" | "user" | "done", reason?: string) => {
    const tabs = (await ctx.call("browser.tabs", {}).catch(() => ({ tabs: [] as TabInfo[] }))).tabs;
    const t = tabs.find((x) => x.tab === tab);
    show(ctx, tab, {
      type: "browser",
      ...(vm?.hasThread(ctx.thread.id)
        ? { environment: "vm" as const }
        : chromeTabId(tab) !== undefined
          ? { environment: "chrome" as const }
          : {}),
      tab,
      url: t?.url ?? "",
      title: t?.title ?? "",
      state,
      ...(reason ? { reason } : {}),
    });
  };

  /** An agent only touches tabs of its own profile, and not while another agent is driving them. */
  const own = async (ctx: Pick<ToolContext, "agent" | "call">, id: string): Promise<string> => {
    const t = (await ctx.call("browser.tabs", {})).tabs.find((x) => x.tab === id);
    if (!t) throw new Error(`unknown tab ${id}; open one with browser_open`);
    if (t.profile !== profileFor(ctx.agent))
      throw new Error(`tab ${id} belongs to another browser profile; open your own tab`);
    if (t.control.kind === "agent" && t.control.by !== ctx.agent.id)
      throw new Error(`tab ${id} is being used by another agent; open your own tab`);
    return id;
  };

  /** The newest tab this chat's cards show that the agent may still drive: browsing goes on there, not in a new tab. */
  const chatTab = async (ctx: ToolContext): Promise<string | undefined> => {
    const shown = store.messages
      .list(ctx.thread.id, CHAT_TAB_LOOKBACK)
      .flatMap((m) => m.parts.flatMap((p) => (p.type === "browser" ? [p.tab] : [])))
      .reverse();
    if (!shown.length) return undefined;
    const open = (await ctx.call("browser.tabs", {})).tabs;
    return shown.find((id) => {
      const t = open.find((x) => x.tab === id);
      return (
        t?.profile === profileFor(ctx.agent) &&
        (t.control.kind === "idle" || (t.control.kind === "agent" && t.control.by === ctx.agent.id))
      );
    });
  };

  const attachable = attachableIn(store, home, vm);
  return [
    browserEvaluateTool(store, home, own, vm),
    browserDoTool(store, home, own, card, attachable),
    browserSignInTool(store, signIn, own, vm),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_open",
      description:
        "Open a URL in your browser: in the tab this chat already uses (or `tab`), else a new one; `new_tab` for another beside it. The owner's embedded browser when the APX app is open, else APX's own on its computer; either way they can watch and take over. Returns the tab id. For reading or looking something up, web_read and web_search are faster; use the browser when a page needs JavaScript, clicks or forms, or when they failed. This is your browser for any site: not the owner's screen (screen_ tools, only when they ask for their computer) nor a browser an MCP server brings (another profile, logged out, the owner cannot see it). When a page fails, retry or browser_handoff; never switch. Then browser_snapshot gives refs for browser_click and browser_type (wait_s waits for the page); browser_text reads it.",
      args: z.object({
        url: z.string().describe("http(s) URL"),
        tab: tabArg.optional().describe("tab id to load it in"),
        new_tab: z.boolean().optional().describe("open another tab instead of reusing this chat's"),
        chrome: z
          .boolean()
          .optional()
          .describe(
            "in the owner's own Chrome (signed in, they watch): when they ask for it, or a site needs their login",
          ),
      }),
      effect: "external",
      // The owner's signed-in Chrome is theirs: a new tab there asks, unless the mode lets the agent act alone.
      confirm: (a) => (a.chrome ? "ask" : urlConfirm(a.url)),
      untrustedWhy: "url_data",
      // Over the core's own wait when the owner's Chrome has to be started first (rule 9).
      deadlineMs: 45_000,
      title: (a) => `Opened ${host(a.url)}`,
      async run(a, ctx) {
        const shown = a.tab ? await own(ctx, a.tab) : a.new_tab ? undefined : await chatTab(ctx);
        // Asked for the owner's Chrome, a tab of APX's browser is not reused.
        const reuse = a.chrome && shown && chromeTabId(shown) === undefined ? undefined : shown;
        if (reuse) {
          const r = await ctx.call("browser.navigate", { tab: reuse, url: a.url, by: ctx.agent.id });
          await card(ctx, reuse, "agent");
          return `tab ${reuse} · ${r.title} · ${r.url}\nNext: browser_snapshot to see the page.`;
        }
        const t = await ctx.call("browser.open", {
          url: a.url,
          profile: profileFor(ctx.agent),
          by: ctx.agent.id,
          ...(a.chrome ? { chrome: true } : {}),
        });
        await card(ctx, t.tab, "agent");
        return `tab ${t.tab} · ${t.title} · ${t.url}\nNext: browser_snapshot to see the page.`;
      },
    }),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_snapshot",
      description:
        "Accessibility snapshot of a tab: interactive elements with refs (e12) for click/type, and a picture of the tab. Untrusted web content.",
      args: z.object({
        tab: tabArg,
        wait_s: z.number().int().min(1).max(10).optional().describe("seconds to wait before reading"),
      }),
      effect: "none",
      deadlineMs: 30_000,
      title: () => "Read the page",
      async run(a, ctx) {
        const tab = await own(ctx, a.tab);
        if (a.wait_s) await setTimeout(a.wait_s * 1000, undefined, { signal: ctx.signal });
        const r = await ctx.call("browser.snapshot", { tab, max_chars: 12_000 });
        await look(ctx, tab, r.title);
        return untrusted("web_snapshot", { tab, ...(r.document ? { document: r.document } : {}) }, cap(r.tree));
      },
    }),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_text",
      description: "Visible text of the page, paginated. Use it to read content. Untrusted web content.",
      args: z.object({
        tab: tabArg,
        offset: z.number().int().min(0).optional().describe("char offset for the next page"),
      }),
      effect: "none",
      deadlineMs: 30_000,
      title: () => "Read the text",
      async run(a, ctx) {
        const tab = await own(ctx, a.tab);
        const r = await ctx.call("browser.text", { tab, offset: a.offset ?? 0, max_chars: 8000 });
        const more = r.truncated ? `\n[${r.total} chars total; call again with offset]` : "";
        return `${untrusted("web_text", { source: r.url }, r.text)}${more}`;
      },
    }),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_click",
      description: "Click an element by ref from the last snapshot.",
      args: z.object({ tab: tabArg, ref: refArg }),
      effect: "external",
      deadlineMs: 30_000,
      title: (a) => `Clicked ${a.ref}`,
      async run(a, ctx) {
        const tab = await own(ctx, a.tab);
        const r = await ctx.call("browser.click", { tab, ref: a.ref, by: ctx.agent.id });
        await card(ctx, tab, "agent");
        if (r.dialog) return `clicked ${a.ref} · ${r.url}.${opened(r.dialog)}`;
        return `clicked ${a.ref} · now at ${r.url}. Take a new browser_snapshot to check it did what you meant.`;
      },
    }),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_type",
      description:
        "Type text into a field by ref; in a list, the option to pick; in a file field, a local file's full path to attach. Password, 2FA and card fields are refused: use browser_sign_in, or browser_handoff.",
      args: z.object({
        tab: tabArg,
        ref: refArg,
        text: z.string().max(10_000),
        submit: z.boolean().optional().describe("press Enter after"),
      }),
      effect: "external",
      // After reading a page that may steer the agent, the owner decides, unless the page is served by this computer
      // and APX's browser checks that as it types (DECISIONS.md#d-212).
      confirm: "untrusted",
      onThisComputer: async (a, ctx) => {
        if (chromeTabId(a.tab) !== undefined) return false;
        const url = (await ctx.call("browser.tabs", {})).tabs.find((t) => t.tab === a.tab)?.url;
        return url !== undefined && servedHere(url, appPorts());
      },
      deadlineMs: 30_000,
      title: (a) => `Typed into ${a.ref}`,
      async run(a, ctx) {
        const tab = await own(ctx, a.tab);
        const file = attachable(a.text, ctx.thread);
        const r = await ctx.call("browser.type", {
          tab,
          ref: a.ref,
          text: file ?? a.text,
          ...(file ? { upload: true } : {}),
          submit: a.submit ?? false,
          by: ctx.agent.id,
          ...(ctx.onThisComputer ? { local_only: true } : {}),
        });
        if (r.dialog)
          return `typed into ${a.ref}${a.submit ? " and pressed Enter" : ""} · ${r.url}.${opened(r.dialog)}`;
        return `typed into ${a.ref}${a.submit ? " and pressed Enter" : ""} · ${r.url}. Take a new browser_snapshot to check it worked (a message sent, a form gone) before saying it did.`;
      },
    }),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_use_my_login",
      description:
        "When a site asks to log in and the owner is likely already logged in there in their own browser (Chrome, Brave, Arc, Edge, Zen, Firefox): ask to copy that site's session cookies into your browser profile, then reload the tab. It waits for the owner's OK on a card in every mode, unless they said always for you and your browser profile is the shared one. Try this before browser_handoff for sites like Gmail, GitHub or Notion.",
      args: z.object({
        domain: z
          .string()
          .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i)
          .describe("the site's main domain, like google.com or github.com"),
      }),
      effect: "local",
      confirm: "always",
      // The owner's logins leave their browser only on their word: a grant counts only for the shared profile, which
      // every agent's profile is unless the owner chose another (DECISIONS.md#d-143).
      keepsCard: (_a, agent) => (profileFor(agent) === "shared" ? "grant" : "card"),
      deadlineMs: 150_000,
      title: (a) => `Used your session on ${String(a.domain)}`,
      async run(a, ctx) {
        const asOwner = ctx.callAsOwner;
        if (!asOwner) return "not run: the owner did not approve it";
        const profile = profileFor(ctx.agent);
        if (profile === "incognito")
          return "refused: your browser profile is incognito; ask the owner to log in instead";
        const site = a.domain.toLowerCase().replace(/^\./, "");
        // The browser where the owner has the most of this site's cookies is where they are logged in.
        let best: { source: string; browser: string; domains: string[]; count: number } | undefined;
        // One browser that cannot be read (an old profile, a damaged file) does not hide a login in another.
        const unread: string[] = [];
        for (const s of (await asOwner("browser.cookie_sources", {})).sources) {
          const read = await asOwner("browser.cookie_domains", { source: s.id, filter: site }).catch(() => undefined);
          if (!read) unread.push(`${s.browser} (${s.profile})`);
          const found = (read?.domains ?? []).filter(
            (d) => d.domain.replace(/^\./, "") === site || d.domain.endsWith(`.${site}`),
          );
          const count = found.reduce((n, d) => n + d.count, 0);
          if (count > (best?.count ?? 0))
            best = { source: s.id, browser: `${s.browser} (${s.profile})`, domains: found.map((d) => d.domain), count };
        }
        if (!best)
          return `no session for ${site} in the owner's browsers${unread.length ? ` (could not read ${unread.join(", ")})` : ""}; use browser_handoff so they log in`;
        // From here on the owner's sessions may be in this profile (DECISIONS.md#d-283).
        markOwnerSessions(store, profile);
        const r = await asOwner("browser.import_cookies", {
          source: best.source,
          domains: best.domains.slice(0, 50),
          profile: profile as "shared" | `agent:${string}`,
        });
        return `copied ${r.imported} cookies for ${site} from ${best.browser}. Reload the tab (browser_open with the same URL and tab) and take a new snapshot.`;
      },
    }),
    defineTool({
      needsCap: BROWSER_CAP,
      name: "browser_handoff",
      description:
        "Ask the owner into a tab for what only they can do there: a login browser_sign_in could not fill, 2FA by SMS, a captcha, a site that blocks you. They get a card in this chat, its task, the Inbox and their phone with a button into this very tab, also when it is on localhost: never send them a link to open, nor ask them to reach your browser some other way. It waits; a late answer reaches you in a new turn, so keep what the page needs (your local server) running. Then go on in it yourself. Never ask for passwords in chat.",
      args: z.object({ tab: tabArg, reason: z.string().max(300).describe("what the owner must do, short, to them") }),
      effect: "none",
      deadlineMs: 20 * 60_000,
      title: (a) => `Asked you to: ${String(a.reason).slice(0, 60)}`,
      async run(a, ctx) {
        const tab = await own(ctx, a.tab);
        const open = (await ctx.call("browser.tabs", {})).tabs.find((t) => t.tab === tab);
        if (open?.control.kind === "handoff" || open?.control.kind === "user")
          return "not done: the owner already has this tab, or a card asking them into it; their answer reaches you. End your turn.";
        // The owner may log in while they have the tab (DECISIONS.md#d-283).
        markOwnerSessions(store, profileFor(ctx.agent));
        await card(ctx, tab, "handoff", a.reason);
        // The browser marks the tab as theirs meanwhile. Its own wait does not matter: the card is what is answered.
        void ctx
          .call("browser.handoff", { tab, reason: a.reason, by: ctx.agent.id, timeout_s: HANDOFF_S })
          .catch(() => undefined);
        const environment = vm?.hasThread(ctx.thread.id) ? "vm" : chromeTabId(tab) !== undefined ? "chrome" : undefined;
        const r = await ctx.askInTab(a.reason, {
          tab,
          url: open?.url ?? "",
          title: (open?.title ?? "").slice(0, 200),
          ...(environment ? { environment } : {}),
        });
        if (r.state === "answered") {
          const now = tabRequest(r)?.tab ?? tab;
          await card(ctx, now, "agent");
          return `the owner answered: ${r.answer ?? "done"}. Tab ${now} is yours again: take a new snapshot.`;
        }
        return r.state === "pending"
          ? r.held
            ? HELD_ANSWER
            : "the owner has not come yet. The card stays open, and their answer reaches you in a new turn: leave the page working, and end your turn without asking again."
          : "the owner did not do it; tell them what stays undone and stop.";
      },
    }),
  ];
}
