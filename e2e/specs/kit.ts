// What every spec shares: the core's protocol, the outside world (e2e/env.ts's control API), and a page that fails
// its test on any console error or uncaught exception.
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { ALL_SLIDES } from "../../apps/web/src/shell/welcomeFilm.ts";
import { startPageCoverage } from "../coverage.ts";
import { coreOwnsHome } from "../sandbox.ts";

const core = `http://127.0.0.1:${process.env.E2E_PORT ?? 7460}`;
const control = `http://127.0.0.1:${process.env.E2E_CONTROL_PORT ?? 7461}`;
const post = (url: string, body: unknown = {}) => fetch(url, { method: "POST", body: JSON.stringify(body) });
let seq = 0;

type SandboxInfo = { run: string; home: string; whatsappPort: number };
let checked: Promise<SandboxInfo> | undefined;
/**
 * The control API and the core are this run's sandbox (its id, its home's core), checked once before the first call:
 * never a core someone else left on the port.
 */
export function ownSandbox(): Promise<SandboxInfo> {
  checked ??= (async () => {
    const info = (await (await fetch(`${control}/info`)).json()) as SandboxInfo;
    if (process.env.E2E_RUN && info.run !== process.env.E2E_RUN)
      throw new Error(`${control} belongs to another e2e run (${info.run ?? "unknown"}), not this one`);
    if (!info.home || !(await coreOwnsHome(core, info.home)))
      throw new Error(`${core} is not this sandbox's core: refusing to talk to it`);
    return info;
  })();
  return checked;
}

async function phoneRequest(path: string, body?: object): Promise<Response> {
  const { run, whatsappPort } = await ownSandbox();
  if (!Number.isInteger(whatsappPort) || whatsappPort < 1 || whatsappPort > 65535)
    throw new Error("This sandbox did not publish a WhatsApp phone port");
  const url = `http://127.0.0.1:${whatsappPort}${path}`;
  const response = await (body === undefined ? fetch(url) : post(url, body));
  if (!response.ok || response.headers.get("x-apx-e2e-run") !== run)
    throw new Error(`WhatsApp ${path}: unexpected phone response (HTTP ${response.status}, run ${run})`);
  return response;
}

/** A protocol call, as the owner. */
export async function rpc<T = Record<string, unknown>>(method: string, params: unknown = {}): Promise<T> {
  await ownSandbox();
  const res = await fetch(`${core}/rpc/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": `e2e-${Date.now()}-${seq++}` },
    body: JSON.stringify(params),
  });
  const body = (await res.json()) as { ok: boolean; result?: T; error?: { message: string } };
  if (!body.ok) throw new Error(`${method}: ${body.error?.message}`);
  return body.result as T;
}

/** The emulated outside: where things are, a Telegram user writing, what the bot sent. */
export const world = {
  info: async () => {
    await ownSandbox();
    return (await (await fetch(`${control}/info`)).json()) as {
      run: string;
      dir: string;
      repo: string;
      home: string;
      token: string;
      core: string;
      /** The fake model's server, which also embeds (Ollama-style). */
      llm: string;
      discord: string;
      slack: { bot: string; app: string };
      /** A service on this computer that Flow HTTP steps may call. */
      service: string;
    };
  },
  /** What reached that service: each request's method, path, headers and body. */
  serviceCalls: async () =>
    (
      (await (await fetch(`${control}/service/calls`)).json()) as {
        calls: { method: string; url: string; headers: Record<string, string>; body: string }[];
      }
    ).calls,
  /** Whether any request the model got carried this text. */
  modelCarried: async (text: string) =>
    (
      (await (await fetch(`${control}/llm/carried`, { method: "POST", body: JSON.stringify({ text }) })).json()) as {
        carried: boolean;
      }
    ).carried,
  /** Keeps worker slots occupied until the browser observes their queued siblings. */
  workerGate: async (hold: boolean) => {
    await ownSandbox();
    const res = await post(`${control}/llm/worker-gate`, { hold });
    if (!res.ok) throw new Error(`Worker gate: ${res.status}`);
  },
  streamGate: async (text: string, action: "hold" | "next" | "clear") => {
    await ownSandbox();
    const res = await post(`${control}/llm/stream-gate`, { text, action });
    if (!res.ok) throw new Error(`Stream gate: ${res.status}`);
  },
  /** Stops the core's clock at `at` (ISO), or lets it run again with null. */
  clock: async (at: string | null) => {
    await post(`${control}/clock`, { at });
  },
  /** The model app on this computer (Ollama-like) opens or closes. */
  localModels: async (open: boolean) => {
    await post(`${control}/local-models`, { open });
  },
  /** Chats the model app on this computer answered. */
  localChats: async () => ((await (await fetch(`${control}/local-models`)).json()) as { chats: number }).chats,
  desktopTrash: async () => (await (await fetch(`${control}/desktop/trash`)).json()) as { paths: string[] },
  /** The sandbox's APX app: each time the core opened it, and the connection it saved for it. */
  desktopApp: async () =>
    (await (await fetch(`${control}/desktop/app`)).json()) as {
      opened: { command: string; args: string[] }[];
      connection: { mode: string; home?: string; port?: number; home_id?: string } | null;
    },
  telegram: async (from: { id: number; name: string }, text: string) => {
    await fetch(`${control}/tg/message`, { method: "POST", body: JSON.stringify({ from, text }) });
  },
  /** Someone writing in a Telegram group the bot is in; `mention` @mentions the bot. */
  telegramGroup: async (
    from: { id: number; name: string; username?: string },
    chat: { id: number; title: string },
    text: string,
    mention?: string,
  ) => {
    const at = mention ? text.indexOf(mention) : -1;
    const extra = at >= 0 ? { entities: [{ type: "mention", offset: at, length: mention?.length ?? 0 }] } : {};
    await post(`${control}/tg/message`, { from, text, chat: { ...chat, type: "supergroup" }, extra });
  },
  /** Someone writing to the Discord or Slack bot in a direct message, and what the bot sent them. */
  dm: async (channel: "dc" | "sl", from: { id: string; name: string }, text: string) => {
    await post(`${control}/${channel}/message`, { from, text });
  },
  /** Someone writing in a room of the Discord server, and what the bot posted there. */
  room: async (from: { id: string; name: string }, room: string, text: string) => {
    await post(`${control}/dc/message`, { from, text, room });
  },
  roomPosts: async (room: string) =>
    (
      (await (await fetch(`${control}/dc/room?room=${room}`)).json()) as {
        sent: Array<{ text?: string; reply: boolean }>;
      }
    ).sent,
  dmSentTo: async (channel: "dc" | "sl", user: string) =>
    ((await (await fetch(`${control}/${channel}/sent?user=${user}`)).json()) as { sent: Array<{ text?: string }> })
      .sent,
  /** Streamed drafts sent to a chat (APX sends none: a draft locks the owner's Telegram chat). */
  draftsTo: async (chat: number) =>
    ((await (await fetch(`${control}/tg/drafts?chat=${chat}`)).json()) as { drafts: Array<{ text?: string }> }).drafts,
  sentTo: async (chat: number) =>
    ((await (await fetch(`${control}/tg/sent?chat=${chat}`)).json()) as { sent: Array<{ text?: string }> }).sent,
  /** The owner's phone on WhatsApp: scan the QR, write in "Message yourself", someone else writing. */
  whatsapp: {
    scan: () => phoneRequest("/scan", {}),
    fromOwner: (text: string) => phoneRequest("/owner", { text }),
    /** Someone writes; resolves with WhatsApp's id of the message. */
    message: async (from: { phone: string; name: string }, text: string) =>
      ((await (await phoneRequest("/message", { from, text })).json()) as { id: string }).id,
    /** The phone holds a message's real content (a video APX kept only as a placeholder), to send when asked again. */
    keep: (id: string, content: object) => phoneRequest("/keep", { id, content }),
    /** Someone sends a file: `content` as WhatsApp shapes it (videoMessage, documentMessage…), `bytes` base64. */
    media: (from: { phone: string; name: string }, content: object) => phoneRequest("/media", { from, content }),
    /** The last message sent to `jid` reaches their phone (3) or is read (4). */
    receipt: (jid: string, status: 3 | 4) => phoneRequest("/receipt", { jid, status }),
    presence: (jid: string, online: boolean) => phoneRequest("/presence", { jid, online }),
    /** Someone puts an emoji on the last message sent to them ("": takes it off). */
    react: (from: { phone: string; name: string }, emoji: string) => phoneRequest("/react", { from, emoji }),
    /** The line is added to a group (`announce`: only admins may write there). */
    joinGroup: (group: string, subject: string, announce = false) =>
      phoneRequest("/group/join", { group, subject, announce }),
    /** Someone writes in a group (`mention`: they @mention the line). */
    inGroup: (from: { phone: string; name: string }, group: string, text: string, mention = false) =>
      phoneRequest("/group/message", { from, group, text, mention }),
    /** The owner types in a group on the line's phone. */
    ownerInGroup: (group: string, text: string) => phoneRequest("/group/owner", { group, text }),
    sentTo: async (jid: string) =>
      ((await (await phoneRequest(`/sent?jid=${encodeURIComponent(jid)}`)).json()) as { sent: string[] }).sent,
  },
  llmCalls: async () => ((await (await fetch(`${control}/llm/calls`)).json()) as { calls: number }).calls,
};

/** Polls until `fn` returns something truthy. */
export async function until<T>(fn: () => Promise<T | undefined | false>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 150));
  }
}

// Noise that is not the app's: the favicon, a fetch the browser aborts when a test navigates away, this kit's own
// init script refused by a preview frame that runs no scripts (the signature preview), and an agent's HTML whose own
// scripts the chat's preview frame refuses (only its nonce'd sizing script runs there).
const IGNORED = [
  /favicon/i,
  /net::ERR_ABORTED/,
  /^Blocked script execution in 'about:srcdoc'.*'allow-scripts'/,
  /^Executing inline (script|event handler) violates the following Content Security Policy directive 'script-src 'nonce-[\w-]+''/,
];

export const test = base.extend<{
  page: Page;
  cornerCards: boolean;
  welcome: boolean;
  desktopInstallNotice: boolean;
  diskWarning: boolean;
  recentChats: boolean;
  shortChannelSettings: boolean;
  expectedConsoleErrors: Array<{ path: string; text: string }>;
}>({
  // The corner cards and the welcome cover what sits under them, so they start closed unless a spec is about them.
  cornerCards: [false, { option: true }],
  welcome: [false, { option: true }],
  desktopInstallNotice: [false, { option: true }],
  // The machine running the tests may be short of disk: its warning card stays out unless a spec is about it.
  diskWarning: [false, { option: true }],
  // The sidebar repeats the last chats' names: folded unless a spec is about them.
  recentChats: [false, { option: true }],
  // A channel's settings and its cards show everything, unless a spec is about the short view people start with.
  shortChannelSettings: [false, { option: true }],
  // A deliberate negative journey must name each browser network error and observe it exactly once.
  expectedConsoleErrors: [[], { option: true }],
  page: async (
    {
      page,
      cornerCards,
      welcome,
      desktopInstallNotice,
      diskWarning,
      recentChats,
      shortChannelSettings,
      expectedConsoleErrors,
    },
    use,
  ) => {
    if (!recentChats) await foldRecentChats(page);
    if (!shortChannelSettings) await showAllChannelSettings(page);
    if (!diskWarning) {
      const gb = 1024 ** 3;
      await page.route("**/rpc/storage.status", (route) =>
        route.fulfill({
          json: {
            ok: true,
            result: { free_bytes: 100 * gb, total_bytes: 500 * gb, low: false, threshold_bytes: 5 * gb },
          },
        }),
      );
    }
    if (!desktopInstallNotice) {
      await page.route("**/rpc/desktop.install_status", (route) =>
        route.fulfill({
          json: { ok: true, result: { available: true, installed: true, phase: "idle", received: 0 } },
        }),
      );
    }
    const finishCoverage = await startPageCoverage(page);
    if (!cornerCards || !welcome)
      await page.addInitScript(
        (seed) => {
          // It also runs in sandboxed widget frames, which have no storage.
          try {
            if (!localStorage.getItem("apx.corner")) localStorage.setItem("apx.corner", JSON.stringify(seed));
          } catch {}
        },
        { ...(cornerCards ? {} : { discord: true, star: true }), ...(welcome ? {} : { welcomeSeen: ALL_SLIDES }) },
      );
    const errors: string[] = [];
    const expectedErrors = expectedConsoleErrors.map((error) => ({ ...error, seen: 0 }));
    page.on("console", (m) => {
      if (m.type() !== "error" || IGNORED.some((r) => r.test(m.text()))) return;
      const expected = expectedErrors.find(
        (error) => m.text() === error.text && m.location().url === new URL(error.path, core).href,
      );
      if (expected) expected.seen++;
      else errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(`uncaught: ${e.message}`));
    page.on("response", (r) => {
      if (r.status() >= 500) errors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    });
    try {
      await use(page);
    } finally {
      await finishCoverage();
    }
    expect(errors, "console errors").toEqual([]);
    expect(
      expectedErrors.map((error) => error.seen),
      "each deliberate network error occurs exactly once",
    ).toEqual(expectedErrors.map(() => 1));
  },
});
export { expect };

/**
 * What the sidebar calls the emulated accounts: the name their app gives them (the fake phone's WhatsApp profile, the
 * fake bot's name), since a name that only repeats the app's says nothing its icon does not.
 */
export const ACCOUNT_NAME = { whatsapp: "Acme line", telegram: "Acme Desk", discord: "@apx_test_bot" } as const;

/** The sidebar's recent chats start folded: a chat named in a spec is then only where the spec looks for it. */
async function foldRecentChats(page: Page) {
  await page.addInitScript(() => {
    // It also runs in sandboxed widget frames, which have no storage.
    try {
      const prefs = JSON.parse(localStorage.getItem("apx.prefs") ?? "{}");
      localStorage.setItem("apx.prefs", JSON.stringify({ ...prefs, chatsFolded: true }));
    } catch {}
  });
}

/**
 * Settings and cards open on the short view: this turns Advanced on as soon as one shows, as a person who wants all of
 * it does. A spec that needs the short view says so (`shortChannelSettings`).
 */
async function showAllChannelSettings(page: Page) {
  // Not the one of a card left behind an open dialog: it cannot be clicked until the dialog closes.
  const unchecked =
    '.chan__advanced:not([aria-hidden="true"] *, [data-base-ui-inert] *) [role="switch"][aria-checked="false"]';
  const off = page.locator(`body:not(:has(.apx-dialog__backdrop)) ${unchecked}, [role="dialog"] ${unchecked}`).first();
  // One may still open between finding the switch and the click: it is let go, and found again later.
  await page.addLocatorHandler(off, () => off.click({ timeout: 1_000 }).catch(() => {}), { noWaitAfter: true });
}

/** In New channel: the app, named after "Another app" when it is not one of the first. */
export async function pickApp(page: Page, name: string) {
  const pick = page.getByRole("dialog", { name: "Nuevo canal", exact: true });
  const app = pick.getByRole("button", { name: new RegExp(`^${name}`) });
  if (!["WhatsApp", "Telegram", "Discord", "Email"].includes(name))
    await pick.getByRole("button", { name: /^Otra app/ }).click();
  await app.click();
}

/** Opens the panel (the setup wizard stays closed unless a test wants it). */
export async function open(page: Page, hash = "") {
  await page.goto(`/${hash}`);
  await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
}

/** A row of the sidebar's menu, in sight: one of those under "Más" after unfolding it. */
export async function menuRow(page: Page, name: string) {
  const nav = page.locator(".sidebar__nav");
  const row = nav.getByRole("button", { name: new RegExp(`^${name}`) }).first();
  const more = nav.getByRole("button", { name: /^(Más|More)/ });
  await expect(async () => {
    if (!(await row.isVisible())) await more.click({ timeout: 2_000 });
    await expect(row).toBeVisible({ timeout: 2_000 });
    // Still there: while the panel loads, or the screen it belongs to closes, it may be on its way under "Más".
    await page.waitForTimeout(250);
    await expect(row).toBeVisible({ timeout: 100 });
  }).toPass({ timeout: 10_000 });
  return row;
}

/** Opens a section of the sidebar whose items are beside its row (Proyectos, Canales, Sesiones externas, Apps). */
export async function openSection(page: Page, name: "Canales" | "Sesiones externas" | "Apps" | "Proyectos") {
  const list = page.getByRole("dialog", { name, exact: true });
  await expect(async () => {
    const row = await menuRow(page, name);
    // Its row says so, not the list: one still fading out is visible.
    if ((await row.getAttribute("aria-expanded", { timeout: 2_000 })) !== "true") await row.click({ timeout: 2_000 });
    await expect(list).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
  return list;
}

/** The sidebar's projects, beside their row. */
export const projectList = (page: Page) => openSection(page, "Proyectos");

/** Opens a project from the sidebar. */
export async function openProject(page: Page, name: string) {
  const row = (await projectList(page)).getByRole("group", { name, exact: true });
  // By its row: the button may also say it is the base project, or what is unread.
  await row.getByRole("button").first().click();
}

/** Projects' "+". */
export async function newProject(page: Page) {
  await (await projectList(page)).getByRole("button", { name: "Nuevo proyecto", exact: true }).click();
}

/** Narrows the Inbox to an account, from Channels. */
export async function pickAccount(page: Page, name: string) {
  const list = await openSection(page, "Canales");
  // By its name alone: the row may also count what is unread.
  await list.locator("[data-channel-id]").filter({ hasText: name }).getByRole("button").first().click();
}

/** Channels' "+". */
export async function newChannel(page: Page) {
  const list = await openSection(page, "Canales");
  await list.getByRole("button", { name: "Nuevo canal" }).click();
}

/**
 * A hint is the design system's Tooltip, never a native title: hovered, one of `targets` shows `text`. Each target
 * gets a short wall-clock look, so a list of candidates (counts side by side) finds the one that carries it.
 */
export async function expectHint(page: Page, targets: Locator, text: string | RegExp) {
  const tip = page.locator(".apx-tooltip");
  for (const target of await targets.all()) {
    await target.hover();
    try {
      await expect(tip).toHaveText(text, { timeout: 5_000 });
      return;
    } catch {
      await page.mouse.move(0, 0);
    }
  }
  throw new Error(`no hint ${String(text)} on ${String(targets)}`);
}

const TASK_LISTS = {
  tasks: /^(Tareas|Tasks)/,
  errands: /^(Recados|Errands)/,
  ideas: /^Ideas/,
  commitments: /^(Compromisos|Commitments)/,
};

/** One of the Tasks screen's four lists. What nobody works on yet is an idea. */
export async function openTaskList(page: Page, list: keyof typeof TASK_LISTS) {
  await page.locator(".tasks__bar").getByRole("tab", { name: TASK_LISTS[list] }).click();
}

/** Opens an extension's page in the Marketplace: searched by name, then its row. */
export async function openExtension(page: Page, name: string) {
  await (await menuRow(page, "Marketplace")).click();
  await page.getByRole("searchbox", { name: "Buscar en el Marketplace" }).fill(name);
  await page
    .getByRole("main")
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .first()
    .click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

/** An extension's settings, from the button under its name. */
export async function openExtensionSettings(page: Page) {
  await page
    .locator(".mkt-page__head .mkt-page__act")
    .getByRole("button", { name: "Configuración", exact: true })
    .click();
  return page.getByRole("dialog", { name: /^Configuración de / });
}

/** Opens Settings the way the owner does: from the account menu at the bottom of the sidebar. */
export async function openSettings(page: Page) {
  await page.getByRole("button", { name: /^Cuenta/ }).click();
  await page.getByRole("menuitem", { name: /^Configuración(?! inicial)/ }).click();
}

/** What a task open in `within` can be made to do is under its state (DECISIONS.md#d-355). */
export async function changeTask(page: Page, within: Locator, act: string) {
  await within.getByRole("button", { name: /(Cambiar el estado|Change the state)$/ }).click();
  await page.getByRole("menuitem", { name: act, exact: true }).click();
}

/** A task's two views: its summary and its chat. */
export const taskView = (within: Locator | Page, view: "Resumen" | "Chat") =>
  within.getByRole("radiogroup", { name: "Vista", exact: true }).getByRole("radio", { name: view, exact: true });
