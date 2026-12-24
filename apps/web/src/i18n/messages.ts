// Languages the panel speaks. English is the source; each language is its own chunk, loaded when chosen, so the
// panel downloads and keeps only the one on screen. Every language holds every key (messages.test.ts).
import type { MessageKey } from "./en.ts";

export type { MessageKey };

export type Language = "en" | "es";
export type Messages = Partial<Record<MessageKey, string>>;

export const LANGUAGES: readonly Language[] = ["en", "es"];

const LOADERS: Record<Language, () => Promise<Messages>> = {
  en: () => import("./en.ts").then((m) => m.en),
  es: () => import("./es.ts").then((m) => m.es),
};

export function loadMessages(lang: Language): Promise<Messages> {
  return LOADERS[lang]();
}

/** Strings only one late screen shows: loaded with it (index.ts usePack), never with the first screen. */
const PACKS = {
  telemetrySettings: {
    en: () => import("./telemetry-settings-en.ts").then((m) => m.enTelemetrySettings),
    es: () => import("./telemetry-settings-es.ts").then((m) => m.esTelemetrySettings),
  },
  discovery: {
    en: () => import("./discovery-en.ts").then((m) => m.enDiscovery),
    es: () => import("./discovery-es.ts").then((m) => m.esDiscovery),
  },
  publicCopies: {
    en: () => import("./public-copies-en.ts").then((m) => m.enPublicCopies),
    es: () => import("./public-copies-es.ts").then((m) => m.esPublicCopies),
  },
  cloudAccount: {
    en: () => import("./cloud-account-en.ts").then((m) => m.enCloudAccount),
    es: () => import("./cloud-account-es.ts").then((m) => m.esCloudAccount),
  },
  account: {
    en: () => import("./account-en.ts").then((m) => m.enAccount),
    es: () => import("./account-es.ts").then((m) => m.esAccount),
  },
  car: {
    en: () => import("./car-en.ts").then((m) => m.enCar),
    es: () => import("./car-es.ts").then((m) => m.esCar),
  },
  activityReview: {
    en: () => import("./activity-review-en.ts").then((m) => m.enActivityReview),
    es: () => import("./activity-review-es.ts").then((m) => m.esActivityReview),
  },
  logs: {
    en: () => import("./logs-en.ts").then((m) => m.enLogs),
    es: () => import("./logs-es.ts").then((m) => m.esLogs),
  },
  autoDecisions: {
    en: () => import("./auto-decisions-en.ts").then((m) => m.enAutoDecisions),
    es: () => import("./auto-decisions-es.ts").then((m) => m.esAutoDecisions),
  },
  call: {
    en: () => import("./call-en.ts").then((m) => m.enCall),
    es: () => import("./call-es.ts").then((m) => m.esCall),
  },
  voice: {
    en: () => import("./voice-en.ts").then((m) => m.enVoice),
    es: () => import("./voice-es.ts").then((m) => m.esVoice),
  },
  cards: {
    en: () => import("./cards-en.ts").then((m) => m.enCards),
    es: () => import("./cards-es.ts").then((m) => m.esCards),
  },
  approvals: {
    en: () => import("./approvals-en.ts").then((m) => m.enApprovals),
    es: () => import("./approvals-es.ts").then((m) => m.esApprovals),
  },
  flow: {
    en: () => import("./flow-en.ts").then((m) => m.enFlow),
    es: () => import("./flow-es.ts").then((m) => m.esFlow),
  },
  ingress: {
    en: () => import("./ingress-en.ts").then((m) => m.enIngress),
    es: () => import("./ingress-es.ts").then((m) => m.esIngress),
  },
  secretary: {
    en: () => import("./secretary-en.ts").then((m) => m.enSecretary),
    es: () => import("./secretary-es.ts").then((m) => m.esSecretary),
  },
  threads: {
    en: () => import("./thread-dialogs-en.ts").then((m) => m.enThreadDialogs),
    es: () => import("./thread-dialogs-es.ts").then((m) => m.esThreadDialogs),
  },
  oneAgent: {
    en: () => import("./one-agent-en.ts").then((m) => m.enOneAgent),
    es: () => import("./one-agent-es.ts").then((m) => m.esOneAgent),
  },
  card: {
    en: () => import("./card-en.ts").then((m) => m.enCard),
    es: () => import("./card-es.ts").then((m) => m.esCard),
  },
  hats: {
    en: () => import("./hats-en.ts").then((m) => m.enHats),
    es: () => import("./hats-es.ts").then((m) => m.esHats),
  },
  signatures: {
    en: () => import("./en-email-signatures.ts").then((m) => m.enEmailSignatures),
    es: () => import("./es-email-signatures.ts").then((m) => m.esEmailSignatures),
  },
  browserEdit: {
    en: () => import("./browser-edit-en.ts").then((m) => m.enBrowserEdit),
    es: () => import("./browser-edit-es.ts").then((m) => m.esBrowserEdit),
  },
  computer: {
    en: () => import("./computer-en.ts").then((m) => m.enComputer),
    es: () => import("./computer-es.ts").then((m) => m.esComputer),
  },
  received: {
    en: () => import("./received-en.ts").then((m) => m.enReceived),
    es: () => import("./received-es.ts").then((m) => m.esReceived),
  },
  move: {
    en: () => import("./move-en.ts").then((m) => m.enMove),
    es: () => import("./move-es.ts").then((m) => m.esMove),
  },
  storage: {
    en: () => import("./storage-en.ts").then((m) => m.enStorage),
    es: () => import("./storage-es.ts").then((m) => m.esStorage),
  },
  signIn: {
    en: () => import("./signin-en.ts").then((m) => m.enSignIn),
    es: () => import("./signin-es.ts").then((m) => m.esSignIn),
  },
  // The first run, the connection and pairing screens and About: every screen under setup/.
  setup: {
    en: () => import("./en-setup.ts").then((m) => m.enSetup),
    es: () => import("./es-setup.ts").then((m) => m.esSetup),
  },
  // An agent's editor, what it does for other people, a project's team and org chart, and the agents' settings.
  team: {
    en: () => import("./en-team.ts").then((m) => m.enTeam),
    es: () => import("./es-team.ts").then((m) => m.esTeam),
  },
  // Skills, MCP, integrations, variables and extensions: the Resources screen and what opens from it.
  resources: {
    en: () => import("./en-resources.ts").then((m) => m.enResources),
    es: () => import("./es-resources.ts").then((m) => m.esResources),
  },
  // A project's Memory tab: the note beside the list and the review chat.
  memory: {
    en: () => import("./memory-panel-en.ts").then((m) => m.enMemoryPanel),
    es: () => import("./memory-panel-es.ts").then((m) => m.esMemoryPanel),
  },
  group: {
    en: () => import("./group-en.ts").then((m) => m.enGroup),
    es: () => import("./group-es.ts").then((m) => m.esGroup),
  },
  usage: {
    en: () => import("./sysusage-en.ts").then((m) => m.enSysUsage),
    es: () => import("./sysusage-es.ts").then((m) => m.esSysUsage),
  },
  widgetChat: {
    en: () => import("./widget-chat-en.ts").then((m) => m.enWidgetChat),
    es: () => import("./widget-chat-es.ts").then((m) => m.esWidgetChat),
  },
  // What the system says in a chat (a model switch, a limit, a chip): only once a chat shows one.
  notices: {
    en: () => import("@apx/protocol/notices-en").then((m) => m.noticeEn),
    es: () => import("@apx/protocol/notices-es").then((m) => m.noticeEs),
  },
  // A task's panel, beside the tasks list or a chat.
  taskPanel: {
    en: () => import("./task-panel-en.ts").then((m) => m.enTaskPanel),
    es: () => import("./task-panel-es.ts").then((m) => m.esTaskPanel),
  },
  // The unsaved-changes bar of Settings screens that save with a button.
  unsaved: {
    en: () => import("./unsaved-en.ts").then((m) => m.enUnsaved),
    es: () => import("./unsaved-es.ts").then((m) => m.esUnsaved),
  },
} satisfies Record<string, Record<Language, () => Promise<Messages>>>;
export type Pack = keyof typeof PACKS;

export function loadPack(pack: Pack, lang: Language): Promise<Messages> {
  return PACKS[pack][lang]();
}

/** Each language named in itself, for the pickers. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", es: "Español" };

/** Intl locale for dates and numbers. */
export const LOCALES: Record<Language, string> = { en: "en-US", es: "es-AR" };

export function isLanguage(v: unknown): v is Language {
  return typeof v === "string" && (LANGUAGES as readonly string[]).includes(v);
}

export function defaultLanguage(): Language {
  const nav = typeof navigator === "undefined" ? "en" : navigator.language.toLowerCase();
  return nav.startsWith("es") ? "es" : "en";
}
