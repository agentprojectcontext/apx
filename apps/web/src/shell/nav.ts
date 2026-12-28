// UI navigation state (what is open), separate from data. Plain store so any component can navigate.
import type { ApxMode } from "@apx/ui";
import type { ChannelKind } from "../channels/kinds.ts";
import { createStore, useSlice } from "../data/createStore.ts";
import { rememberSidebar } from "../data/prefs.ts";
import { type ProjectTab, projectTabFrom } from "./projectTabs.ts";

/** The super-agent editor's pages a link can open it on. */
/** What an agent's card opens on, besides itself. */
export type CardPage =
  | "name"
  | "photo"
  | "personality"
  | "own"
  | "role"
  | "model"
  | "profile"
  | "reach"
  | "tools"
  | "skills"
  | "others"
  | "autonomy"
  | "rules"
  | "granted"
  | "browser"
  | "computer"
  | "routines"
  | "tasks"
  | "chats"
  | "activity";

export type PanelKind =
  | "computer"
  | "browser"
  | "terminal"
  | "files"
  | "changes"
  | "widget"
  | "usage"
  | "agents"
  | "processes"
  | "document";

/** A file a chat's agent changed: the folder it was in, its path there, and whether that is the chat's temp folder. */
export type PanelFile = { cwd: string; path: string; scratch: boolean };

type View =
  | "inbox"
  | "project"
  | "app"
  | "tasks"
  | "flows"
  | "routines"
  | "resources"
  | "marketplace"
  | "files"
  | "computers"
  | "memory"
  | "hats"
  | "agents"
  | "channels"
  | "channel"
  | "engine";

export const CONFIG_SECTIONS = [
  "account",
  "appearance",
  "sounds",
  "engines",
  "external",
  "router",
  "helper-model",
  "agents",
  "memory",
  "voices",
  "calls",
  "images",
  "interruptions",
  "activity-review",
  "discovery",
  "browser",
  "desktop",
  "devices",
  "car",
  "api",
  "advanced",
  "storage",
  "move",
  "logs",
] as const;
export type ConfigSection = (typeof CONFIG_SECTIONS)[number];

export const RESOURCE_TABS = ["skills", "mcp", "integrations", "variables", "extensions"] as const;
export type ResourceTab = (typeof RESOURCE_TABS)[number];

/** The parts of a channel account's settings. */
export type AccountPane = "account" | "behavior" | "stickers" | "rooms" | "contacts" | "activity";

/** A channel account's settings open over the screen: an existing one (`id`) or a new one of `kind` being set up. */
export type AccountEdit = { kind: ChannelKind; id: string | undefined; pane: AccountPane };

export type NavState = {
  view: View;
  /** Project open in the project view (also scopes its chat list). */
  projectId: string | undefined;
  projectTab: ProjectTab;
  threadId: string | undefined;
  /** The routine whose runs are open in the Inbox as one chat (instead of a thread). */
  routineId: string | undefined;
  /** A saved contact with no chat yet, open in the Inbox narrowed to their account (instead of a thread). */
  contactId: string | undefined;
  /** The task open in the Inbox (instead of a thread). */
  inboxTaskId: string | undefined;
  appId: string | undefined;
  panel: PanelKind | null;
  /** The side panel fills the window (the chat's own one, with several side by side) instead of its usual column. */
  panelWide: boolean;
  browserTab: string | undefined;
  panelDocument: string | undefined;
  /** The one widget the widget panel shows (moved there from the chat); without one it lists the chat's widgets. */
  panelWidget: string | undefined;
  /** The terminal tab to bring forward in the terminal panel (one just opened to run a command). */
  panelTerminal: string | undefined;
  /** The file to show in the files or changes panel (picked from a chat's list of changed files). */
  panelFile: PanelFile | undefined;
  panelThread: string | undefined;
  panelParent: string | undefined;
  mode: ApxMode;
  /** Show tool-call groups in transcripts (chat header wrench). */
  tools: boolean;
  /** Config modal section, or null when closed. */
  config: ConfigSection | null;
  /** An agent's card, open over the page on its right, by the agent's id; "super" is the super-agent. */
  card: { agent: string; page?: CardPage | undefined } | null;
  /** "New channel": the kinds to pick from, open over the screen. */
  channelPick: boolean;
  /** A channel account's settings, open over the screen. */
  channelEdit: AccountEdit | null;
  /** "Open on your phone" dialog. */
  phone: boolean;
  /** The usage dialog (memory, CPU, disk; the computer's and APX's). */
  usageDialog: boolean;
  /** The ⌘K palette is open. */
  palette: boolean;
  /** Phone-width windows show the chat list or the chat, not both: true while the list is in front. */
  listInFront: boolean;
  /** Tab of Resources (global, and inside a project). */
  resourcesTab: ResourceTab;
  /** The Marketplace's section, and the item whose page is open there. */
  marketSection: MarketSection;
  marketItem: string | undefined;
  /** The variable picked on Resources › Variables (a link from where it is used), and the project it belongs to. */
  variable: string | undefined;
  variableIn: string | undefined;
  /** The channel open in the channel view, and the contact's chat picked in it. */
  channelId: string | undefined;
  channelThread: string | undefined;
  /** The engine whose sessions are open (external sessions: "claude", "codex", "acp:opencode"). */
  engineId: string | undefined;
  /** What a notice or link pointed at, lit once where it shows (see useFlash). */
  focus: string | undefined;
  /** Only go.message may request paging back to an unloaded message in this chat. */
  messageTarget: { thread: string; message: string } | undefined;
  /** The task open beside a tasks list (the Tasks screen or a project's Tasks tab). */
  taskId: string | undefined;
  /** Project filter of the global Flows screen; undefined lists every project. */
  flowProject: string | undefined;
  /** The flow open on the Flows screen (its runs), and whether its editor is open over it. */
  flowId: string | undefined;
  flowEdit: boolean;
  /** The Flows screen shows the project's tables instead of its Flows, with one of them open. */
  flowTables: boolean;
  flowTable: string | undefined;
  /** A task open over any other screen (from a chat), so the owner does not leave it. */
  peekTaskId: string | undefined;
};

const THEME_KEY = "apx.mode";

function initialMode(): ApxMode {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    // Storage blocked: fall through to the system preference.
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export const PANELS: readonly PanelKind[] = [
  "computer",
  "browser",
  "terminal",
  "files",
  "changes",
  "widget",
  "usage",
  "agents",
  "processes",
  "document",
];
const VIEWS: readonly string[] = [
  "tasks",
  "flows",
  "routines",
  "resources",
  "marketplace",
  "files",
  "computers",
  "memory",
  "hats",
  "agents",
  "channels",
];

/** The Marketplace's places: everything to explore, the owner's own, and the corner for whoever builds extensions. */
export const MARKET_SECTIONS = ["extensions", "hats", "mine", "advanced"] as const;
export type MarketSection = (typeof MARKET_SECTIONS)[number];
const marketSectionFrom = (v: string | null): MarketSection =>
  (MARKET_SECTIONS as readonly string[]).includes(v ?? "") ? (v as MarketSection) : "extensions";

/** Deep links: #thread=<id>&panel=<kind>, #app=<id>, #project=<id>&tab=<tab>, #view=tasks&task=<id>. */
function fromHash(): Partial<NavState> {
  const h = new URLSearchParams(window.location.hash.slice(1));
  const phone = /^#phone-link=([a-f0-9]{64})$/.exec(window.location.hash)?.[1];
  if (phone) return { config: "devices", focus: `phone-link:${phone}` };
  const panel = h.get("panel");
  const app = h.get("app");
  const project = h.get("project");
  const tab = h.get("tab");
  const view = h.get("view");
  const channel = h.get("channel");
  return {
    ...(h.get("thread") ? { threadId: h.get("thread") ?? undefined } : {}),
    ...(h.get("routine")
      ? { view: "inbox" as const, routineId: h.get("routine") ?? undefined, threadId: undefined }
      : {}),
    ...(h.get("inbox_task")
      ? {
          view: "inbox" as const,
          inboxTaskId: h.get("inbox_task") ?? undefined,
          threadId: undefined,
          routineId: undefined,
          contactId: undefined,
        }
      : {}),
    ...(h.get("task") ? { taskId: h.get("task") ?? undefined } : {}),
    ...(panel && (PANELS as readonly string[]).includes(panel) ? { panel: panel as PanelKind } : {}),
    panelDocument: panel === "document" ? (h.get("document") ?? undefined) : undefined,
    panelWidget: panel === "widget" ? (h.get("widget") ?? undefined) : undefined,
    ...(project
      ? {
          view: "project" as const,
          projectId: project,
          projectTab: projectTabFrom(tab),
        }
      : {}),
    ...(view && VIEWS.includes(view) ? { view: view as View } : {}),
    ...(h.get("variable")
      ? {
          resourcesTab: "variables" as const,
          variable: h.get("variable") ?? undefined,
          variableIn: h.get("variable_in") ?? undefined,
        }
      : {}),
    ...(view === "marketplace"
      ? { marketSection: marketSectionFrom(h.get("section")), marketItem: h.get("item") ?? undefined }
      : {}),
    ...(view === "flows"
      ? {
          flowProject: h.get("scope") ?? undefined,
          flowId: h.get("flow") ?? undefined,
          flowEdit: h.get("edit") === "1",
          flowTables: h.get("tab") === "tables",
          flowTable: h.get("tab") === "tables" ? (h.get("table") ?? undefined) : undefined,
        }
      : {}),
    ...(app ? { view: "app" as const, appId: app } : {}),
    ...(channel ? { view: "channel" as const, channelId: channel, channelThread: h.get("chat") ?? undefined } : {}),
    // An engine's view opens on one of its sessions or on none: never on the chat the app started with.
    ...(h.get("engine")
      ? { view: "engine" as const, engineId: h.get("engine") ?? undefined, threadId: h.get("thread") ?? undefined }
      : {}),
  };
}

export const nav = createStore<NavState>({
  view: "inbox",
  projectId: undefined,
  projectTab: "overview",
  threadId: "home",
  routineId: undefined,
  contactId: undefined,
  inboxTaskId: undefined,
  appId: undefined,
  panel: null,
  panelWide: false,
  browserTab: undefined,
  panelDocument: undefined,
  panelWidget: undefined,
  panelTerminal: undefined,
  panelFile: undefined,
  panelThread: undefined,
  panelParent: undefined,
  mode: initialMode(),
  tools: true,
  config: null,
  card: null,
  channelPick: false,
  channelEdit: null,
  phone: false,
  usageDialog: false,
  palette: false,
  listInFront: false,
  resourcesTab: "skills",
  marketSection: "extensions",
  marketItem: undefined,
  variable: undefined,
  variableIn: undefined,
  channelId: undefined,
  channelThread: undefined,
  engineId: undefined,
  focus: undefined,
  messageTarget: undefined,
  taskId: undefined,
  peekTaskId: undefined,
  flowProject: undefined,
  flowId: undefined,
  flowEdit: false,
  flowTables: false,
  flowTable: undefined,
  ...fromHash(),
});

/** A place the owner can go back to (overlays like config/palette stay out); `SAME` tells two places apart. */
const PLACE = [
  "view",
  "projectId",
  "projectTab",
  "threadId",
  "routineId",
  "contactId",
  "inboxTaskId",
  "appId",
  "channelId",
  "channelThread",
  "engineId",
  "taskId",
  "flowProject",
  "flowId",
  "flowEdit",
  "flowTables",
  "flowTable",
  "resourcesTab",
  "marketSection",
  "marketItem",
  "variable",
  "variableIn",
  "listInFront",
  "panel",
  "panelWide",
  "browserTab",
  "panelDocument",
  "panelWidget",
  "panelThread",
  "panelParent",
] as const satisfies readonly (keyof NavState)[];
const SAME: readonly (typeof PLACE)[number][] = PLACE.filter(
  (k) => k !== "taskId" && !k.startsWith("panel") && k !== "browserTab",
);
type Place = Pick<NavState, (typeof PLACE)[number]>;

const MAX_HISTORY = 50;

const placeOf = (s: NavState): Place => Object.fromEntries(PLACE.map((k) => [k, s[k]])) as Place;

const samePlace = (a: Place, b: Place): boolean => SAME.every((k) => a[k] === b[k]);

type HistState = { canBack: boolean; canForward: boolean };
const hist = createStore<HistState>({ canBack: false, canForward: false });
const past: Place[] = [];
let future: Place[] = [];
let currentPlace = placeOf(nav.get());
/** True while back/forward applies a place so that restore does not push itself. */
let applyingHistory = false;

function syncHist(): void {
  hist.set({ canBack: past.length > 0, canForward: future.length > 0 });
}

function rememberPlace(next: Place): void {
  if (applyingHistory) return;
  if (samePlace(next, currentPlace)) {
    currentPlace = next;
    return;
  }
  past.push(currentPlace);
  if (past.length > MAX_HISTORY) past.shift();
  future = [];
  currentPlace = next;
  syncHist();
}

function applyPlace(place: Place): void {
  applyingHistory = true;
  nav.set(place);
  currentPlace = place;
  applyingHistory = false;
  syncHist();
}

function variableHash(s: NavState, h: URLSearchParams): void {
  if (s.resourcesTab !== "variables" || !s.variable) return;
  h.set("variable", s.variable);
  if (s.variableIn) h.set("variable_in", s.variableIn);
}

function syncHash(s: NavState): void {
  const h = new URLSearchParams();
  if (s.view === "app" && s.appId) h.set("app", s.appId);
  else if (s.view === "project" && s.projectId) {
    h.set("project", s.projectId);
    h.set("tab", s.projectTab);
    if (s.projectTab === "chats" && s.threadId) h.set("thread", s.threadId);
    if (s.projectTab === "tasks" && s.taskId) h.set("task", s.taskId);
    if (s.projectTab === "resources") variableHash(s, h);
  } else if (
    s.view === "tasks" ||
    s.view === "flows" ||
    s.view === "routines" ||
    s.view === "resources" ||
    s.view === "marketplace" ||
    s.view === "files" ||
    s.view === "computers" ||
    s.view === "memory" ||
    s.view === "hats" ||
    s.view === "agents" ||
    s.view === "channels"
  ) {
    h.set("view", s.view);
    if (s.view === "flows" && s.flowProject) h.set("scope", s.flowProject);
    if (s.view === "flows" && s.flowId) h.set("flow", s.flowId);
    if (s.view === "flows" && s.flowId && s.flowEdit) h.set("edit", "1");
    if (s.view === "flows" && !s.flowId && s.flowTables) h.set("tab", "tables");
    if (s.view === "flows" && !s.flowId && s.flowTables && s.flowTable) h.set("table", s.flowTable);
    if (s.view === "tasks" && s.taskId) h.set("task", s.taskId);
    if (s.view === "resources") variableHash(s, h);
    if (s.view === "marketplace" && s.marketSection !== "extensions") h.set("section", s.marketSection);
    if (s.view === "marketplace" && s.marketItem) h.set("item", s.marketItem);
  } else if (s.view === "channel" && s.channelId) {
    h.set("channel", s.channelId);
    if (s.channelThread) h.set("chat", s.channelThread);
  } else if (s.view === "engine" && s.engineId) {
    h.set("engine", s.engineId);
    if (s.threadId) h.set("thread", s.threadId);
  } else if (s.view === "inbox" && s.routineId) h.set("routine", s.routineId);
  else if (s.view === "inbox" && s.inboxTaskId) h.set("inbox_task", s.inboxTaskId);
  else if (s.threadId) h.set("thread", s.threadId);
  if (s.panel && showsChat(s)) h.set("panel", s.panel);
  if (s.panel === "document" && showsChat(s) && s.panelDocument) h.set("document", s.panelDocument);
  if (s.panel === "widget" && showsChat(s) && s.panelWidget) h.set("widget", s.panelWidget);
  if (s.config === "devices" && s.focus?.startsWith("phone-link:")) {
    history.replaceState(null, "", `#phone-link=${s.focus.slice(11)}`);
    return;
  }
  const next = `#${h.toString()}`;
  if (window.location.hash !== next) history.replaceState(null, "", next);
}

nav.subscribe(() => {
  const s = nav.get();
  if (s.messageTarget) {
    const stillFocused = s.focus === `msg:${s.messageTarget.message}`;
    if (!stillFocused || !samePlace(placeOf(s), currentPlace)) {
      nav.set({ messageTarget: undefined, ...(stillFocused ? { focus: undefined } : {}) });
      return;
    }
  }
  // A card belongs to where it was opened: going somewhere else leaves it.
  if (s.card && !samePlace(placeOf(s), currentPlace)) return nav.set({ card: null });
  // Before the place is remembered, so Back never stops on one that was only half left. A contact picked before they
  // have a chat gives way to whatever opens next: a chat, a routine, another screen.
  if (s.contactId && (s.threadId || s.routineId || s.view !== "inbox")) return nav.set({ contactId: undefined });
  // A task open in the Inbox does too, but it is still there when the owner comes back from another screen.
  if (s.inboxTaskId && (s.threadId || s.routineId || s.contactId)) return nav.set({ inboxTaskId: undefined });
  syncHash(s);
  rememberPlace(placeOf(s));
});

// The browser belongs to the chat it was open in: another chat opens without it, so the page leaves the screen
// (a link or Back that names the browser together with the chat still opens it).
let shownThread = nav.get().threadId;
let shownPanel = nav.get().panel;
nav.subscribe(() => {
  const s = nav.get();
  const left = s.threadId !== shownThread && s.panel === "browser" && shownPanel === "browser" && !applyingHistory;
  shownThread = s.threadId;
  shownPanel = s.panel;
  if (left) nav.set({ panel: null, panelWide: false });
});

// A deep link followed in place (a link in a message, the address bar); replaceState above never fires this. What it
// names comes to the front, on a phone too.
window.addEventListener("hashchange", () => {
  nav.set({
    view: "inbox",
    panel: null,
    listInFront: false,
    ...(nav.get().focus?.startsWith("phone-link:") ? { config: null, focus: undefined } : {}),
    ...fromHash(),
  });
});

/** Inbox, or a project's Chats tab: the list + chat + side panel layout. */
export function showsChat(s: Pick<NavState, "view" | "projectTab">): boolean {
  return s.view === "inbox" || s.view === "engine" || (s.view === "project" && s.projectTab === "chats");
}

export function useNav<T>(select: (s: NavState) => T): T {
  return useSlice(nav, select);
}

export function useNavHistory<T>(select: (s: HistState) => T): T {
  return useSlice(hist, select);
}

export const go = {
  /** Previous place (inbox / project / chat…), not the browser tab history. */
  back() {
    const previous = past.pop();
    if (!previous) return;
    future.unshift(currentPlace);
    applyPlace(previous);
  },
  /** Place undoing the last back. */
  forward() {
    const next = future.shift();
    if (!next) return;
    past.push(currentPlace);
    applyPlace(next);
  },
  inbox() {
    nav.set({ view: "inbox" });
  },
  /** Open a project. Without `tab`, a project opened from another keeps its tab; `threadId` picks the chat in Chats. */
  project(projectId: string, tab?: ProjectTab, threadId?: string) {
    nav.set((s) => ({
      view: "project",
      projectId,
      projectTab: tab ?? (s.view === "project" ? s.projectTab : "overview"),
      threadId: threadId ?? s.threadId,
      // The task open beside the list belongs to the project it was opened in.
      ...(s.projectId !== projectId ? { taskId: undefined } : {}),
    }));
  },
  projectTab(tab: ProjectTab) {
    nav.set({ projectTab: tab });
  },
  /** Open a chat where it lives: inside the open project's Chats tab, else in the Inbox. */
  thread(threadId: string) {
    nav.set((s) =>
      s.view === "project" && s.projectTab === "chats"
        ? { threadId, routineId: undefined, listInFront: false }
        : { view: "inbox", threadId, routineId: undefined, listInFront: false },
    );
  },
  /** A new chat just made takes the place of the empty one it was, wherever it is open; back skips the empty one. */
  madeThread(newId: string, threadId: string) {
    if (nav.get().threadId !== newId) return;
    applyingHistory = true;
    nav.set({ threadId });
    applyingHistory = false;
    currentPlace = placeOf(nav.get());
  },
  /** A chat opened where it lives (an engine's session beside its engine), pointing at one of its messages. */
  message(threadId: string, messageId: string, engine?: string) {
    if (engine) go.engine(engine, threadId);
    else go.thread(threadId);
    nav.set({ focus: `msg:${messageId}`, messageTarget: { thread: threadId, message: messageId } });
  },
  /** Always the Inbox, whatever is open (running pill, deep links). */
  inboxThread(threadId: string) {
    const before = nav.get();
    nav.set({ view: "inbox", threadId, routineId: undefined, listInFront: false });
    // Setup opens Home explicitly even when it is already selected with no hash on the first load.
    if (nav.get() === before) syncHash(before);
  },
  /** A saved contact with no chat yet, beside the account's list in the Inbox: their card and a field to write. */
  contact(personId: string) {
    nav.set({ view: "inbox", contactId: personId, threadId: undefined, routineId: undefined, listInFront: false });
  },
  /** A routine's runs as one chat in the Inbox. */
  routine(routineId: string) {
    nav.set({ view: "inbox", routineId, threadId: undefined, panel: null, listInFront: false });
  },
  /** A task open in the Inbox, in the chat's place. */
  inboxTask(inboxTaskId: string) {
    nav.set({
      view: "inbox",
      inboxTaskId,
      threadId: undefined,
      routineId: undefined,
      contactId: undefined,
      panel: null,
      listInFront: false,
    });
  },
  /** Phone width: back from a chat to the chat list. */
  showList() {
    nav.set({ listInFront: true, panel: null });
  },
  /** A channel's contacts and their chats; `thread` picks one, null goes back to the contacts, none keeps the chat. */
  channel(channelId: string, thread?: string | null) {
    nav.set((s) => ({
      view: "channel",
      channelId,
      channelThread:
        thread === null ? undefined : (thread ?? (s.channelId === channelId ? s.channelThread : undefined)),
    }));
  },
  /** Lights what a notice points at where it shows (see useFlash). */
  focus(key: string) {
    nav.set({ focus: key });
  },
  /** An engine's sessions (Claude Code, Codex…) beside the chat; `thread` opens one. */
  engine(engineId: string, thread?: string) {
    rememberSidebar("engineOrder", engineId);
    nav.set((s) => ({
      view: "engine",
      engineId,
      threadId: thread ?? (s.view === "engine" && s.engineId === engineId ? s.threadId : undefined),
      listInFront: !thread,
    }));
  },
  app(appId: string) {
    nav.set({ view: "app", appId });
  },
  /** The Flows screen; with a flow, its runs, and with `edit` its editor over them. */
  flows(flowProject?: string, flowId?: string, flowEdit = false) {
    nav.set({
      view: "flows",
      flowProject,
      flowId,
      flowEdit: Boolean(flowId) && flowEdit,
      flowTables: false,
      flowTable: undefined,
    });
  },
  /** The Flows screen's Tables: a project's tables, with one open. */
  tables(flowProject?: string, flowTable?: string) {
    nav.set({ view: "flows", flowProject, flowId: undefined, flowEdit: false, flowTables: true, flowTable });
  },
  view(
    view: "tasks" | "routines" | "resources" | "marketplace" | "files" | "computers" | "memory" | "agents" | "channels",
  ) {
    nav.set({ view });
  },
  /** Every hat; with one, that one open, and with "" a new one. */
  hats(hat?: string) {
    nav.set({ view: "hats", ...(hat === undefined ? {} : { focus: `hat:${hat}` }) });
  },
  /** The Marketplace, on a section and, with `item`, that item's page. */
  marketplace(section?: MarketSection, item?: string) {
    nav.set((s) => ({ view: "marketplace", marketSection: section ?? s.marketSection, marketItem: item }));
  },
  /** A task: beside a tasks list when one is open, else over the current screen (a chat, a notice…). */
  task(taskId: string) {
    nav.set((s) =>
      s.view === "tasks" || (s.view === "project" && s.projectTab === "tasks") ? { taskId } : { peekTaskId: taskId },
    );
  },
  /** The whole Tasks screen with this task open (from a task shown over another screen). */
  taskInList(taskId: string) {
    nav.set({ view: "tasks", taskId, peekTaskId: undefined });
  },
  /** A Resources tab: in the open project's Resources tab when a project is open, else the global screen. */
  resources(tab: ResourceTab, global = false) {
    nav.set((s) =>
      s.view === "project" && !global
        ? { projectTab: "resources", resourcesTab: tab, variable: undefined, variableIn: undefined }
        : { view: "resources", resourcesTab: tab, variable: undefined, variableIn: undefined },
    );
  },
  resourcesTab(tab: ResourceTab) {
    nav.set({ resourcesTab: tab, variable: undefined, variableIn: undefined });
  },
  /**
   * Resources › Variables with one variable found and picked: in the open project's Resources tab when a project is
   * open, else the global screen. `project`: the project whose own value it is (none: the global one).
   */
  variable(name: string, project?: string) {
    nav.set((s) => ({
      ...(s.view === "project" ? { projectTab: "resources" as const } : { view: "resources" as const }),
      resourcesTab: "variables" as const,
      variable: name,
      variableIn: project,
    }));
  },
  config(section: ConfigSection | null = "account") {
    nav.set({ config: section, ...(nav.get().focus?.startsWith("phone-link:") ? { focus: undefined } : {}) });
  },
  /** "New channel": pick the kind; with `kind`, the setup of a new account of it right away. */
  newChannel(kind?: ChannelKind) {
    nav.set(
      kind ? { channelPick: false, channelEdit: { kind, id: undefined, pane: "account" } } : { channelPick: true },
    );
  },
  /** A channel account's settings, on one of its parts. */
  channelSettings(kind: ChannelKind, id: string, pane: AccountPane = "account") {
    nav.set({ channelPick: false, channelEdit: { kind, id, pane } });
  },
  closeChannelDialogs() {
    nav.set({ channelPick: false, channelEdit: null });
  },
  palette(open: boolean) {
    nav.set({ palette: open });
  },
  phone(open: boolean) {
    nav.set({ phone: open });
  },
  usageDialog(open: boolean) {
    nav.set({ usageDialog: open });
  },
  /** An agent's card, from anywhere: its id is enough ("super" for the super-agent). Null closes it. */
  agent(agent: string | null, page?: CardPage) {
    nav.set({ config: null, card: agent ? { agent, page } : null });
  },
  /**
   * A sub-chat beside the open chat, in its agents; with no chat open (Tasks, a task over the screen) it opens as a
   * chat itself.
   */
  subthread(thread: string) {
    nav.set((s) => {
      const chat =
        s.view === "inbox" ||
        s.view === "engine" ||
        s.view === "channel" ||
        (s.view === "project" && s.projectTab === "chats");
      if (!chat || !s.threadId || s.peekTaskId)
        return { view: "inbox", threadId: thread, peekTaskId: undefined, panel: null, listInFront: false };
      return { panel: "agents", panelThread: thread, panelParent: s.threadId, listInFront: false };
    });
  },
  /** The agents the open chat called (its delegated conversations). */
  agents() {
    nav.set({ panel: "agents", panelThread: undefined, panelParent: undefined });
  },
  /** The commands the open chat's agent ran. */
  processes() {
    nav.set({ panel: "processes", panelThread: undefined, panelParent: undefined });
  },
  panel(panel: PanelKind | null) {
    nav.set({
      panel,
      panelThread: undefined,
      panelParent: undefined,
      panelWidget: undefined,
      ...(panel ? {} : { panelWide: false }),
    });
  },
  /** The terminal panel, showing that terminal. */
  terminal(terminalId: string) {
    nav.set({ panel: "terminal", panelTerminal: terminalId, panelThread: undefined, panelParent: undefined });
  },
  /** The files panel open on that file, in the chat's folder or its temp folder. */
  file(file: PanelFile) {
    nav.set({ panel: "files", panelFile: file, panelThread: undefined, panelParent: undefined });
  },
  /** The changes panel with that file's changes shown. */
  change(file: PanelFile) {
    nav.set({ panel: "changes", panelFile: file, panelThread: undefined, panelParent: undefined });
  },
  /** The documents panel: that document, or without one the chat's list of them. */
  document(mediaId?: string) {
    nav.set({ panel: "document", panelDocument: mediaId, panelThread: undefined, panelParent: undefined });
  },
  /** The widget panel showing that one widget (the chat keeps a card of it), or without one the chat's widgets. */
  widget(surfaceId?: string) {
    nav.set({ panel: "widget", panelWidget: surfaceId, panelThread: undefined, panelParent: undefined });
  },
  togglePanelWide() {
    nav.set((s) => ({ panelWide: !s.panelWide }));
  },
  togglePanel(panel: PanelKind) {
    nav.set((s) => ({
      panel: s.panel === panel ? null : panel,
      panelWide: s.panel === panel ? false : s.panelWide,
      panelThread: undefined,
      panelParent: undefined,
      panelWidget: undefined,
    }));
  },
  browser(tab?: string) {
    nav.set((s) => ({
      panel: "browser",
      browserTab: tab ?? s.browserTab,
      ...(showsChat(s) ? {} : { view: "inbox" as const, ...besideTask(s) }),
    }));
  },
  toggleTools() {
    nav.set((s) => ({ tools: !s.tools }));
  },
  setMode(mode: ApxMode) {
    nav.set({ mode });
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Not persisted: fine.
    }
    window.apxDesktop?.setTitleBar?.(mode);
  },
  toggleMode() {
    go.setMode(nav.get().mode === "dark" ? "light" : "dark");
  },
};

/** What the panel opens beside when it was asked for from a task open over another screen: that task. */
const besideTask = (s: NavState): Partial<NavState> =>
  s.taskId && (s.view === "tasks" || s.view === "project")
    ? { inboxTaskId: s.taskId, threadId: undefined, routineId: undefined, listInFront: false }
    : {};

/** The whole chat of a task, with its panels: the task shown over the screen gives it its place. */
export const openTaskChat = (thread: string): void => {
  nav.set({ peekTaskId: undefined });
  go.thread(thread);
};
