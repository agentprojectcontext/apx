// Plain values every client may need, with no zod: the browser imports these through `@apx/protocol/client`
// and never loads the schema registry (the core validates; see client.ts).

export const LOCAL_SPEECH_SERVICE = "apx-voice";
// Allow for uv, environment setup, model prefetch, worker startup and synthesis on first use.
export const LOCAL_SPEECH_DEADLINE_MS = 55 * 60_000;

export function isLocalSpeechRequest(params: unknown): boolean {
  return (
    typeof params === "object" && params !== null && "service" in params && params.service === LOCAL_SPEECH_SERVICE
  );
}

export const PROTOCOL_VERSION = 1;

export const ErrorCode = {
  BadRequest: "bad_request",
  NotFound: "not_found",
  UnknownMethod: "unknown_method",
  Unauthorized: "unauthorized",
  Unavailable: "unavailable",
  Timeout: "timeout",
  /** The user took control of the resource (e.g. a browser tab); retry later or ask. */
  PausedByUser: "paused_by_user",
  /** The action would type into a password/OTP/card field: hand off to the human. */
  CredentialField: "credential_field",
  /** The state moved on (answered already, expired): re-read before acting. */
  Conflict: "conflict",
  Internal: "internal",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Upload bounds: audio is transcribed, images reach vision models, and text is read inline. */
// 5 MB is the largest image every provider takes (Anthropic's limit).
export const UPLOAD_LIMITS = {
  imageBytes: 5 * 1024 * 1024,
  fileBytes: 20 * 1024 * 1024,
  audioBytes: 10 * 1024 * 1024,
  /** What someone sends on a channel (a video, a document) is kept up to this size, to play or download. */
  channelBytes: 50 * 1024 * 1024,
} as const;

/** Base64 expansion of the largest composer upload, plus room for its JSON envelope. */
export const FILE_PAYLOAD_BYTES =
  Math.ceil((Math.max(UPLOAD_LIMITS.fileBytes, UPLOAD_LIMITS.audioBytes, UPLOAD_LIMITS.imageBytes) * 4) / 3) +
  64 * 1024;

/**
 * Model calls a turn on APX's own loop may make before it must answer: a long piece of work fits. A routine may set
 * its own; the panel shows this as its default (DECISIONS.md#d-116).
 */
export const TURN_STEPS = 150;

/**
 * What a channel does when the owner set nothing: the agent may answer with an emoji reaction (DECISIONS.md#d-204), and
 * its sealed chats search the web only when the owner asks (DECISIONS.md#d-059). A new account also starts with a
 * pairing code for strangers, a new message slipping into the agent's work, and the owner's words in Home.
 */
export const CHANNEL_DEFAULTS = {
  reactions: true,
  research: "owner",
  strangers: "pair",
  concurrency: "steer",
  owner_thread: "home",
  /** Automatic answers to its contacts per hour: each one, and all together (0: no cap). */
  limits: { per_contact_hour: 20, per_account_hour: 0 },
} as const;

/** `base`, or with the first number that leaves it unlike the names in use ("Reception 2"). */
export function nextName(base: string, used: readonly string[]): string {
  const taken = new Set(used.map((n) => n.toLowerCase()));
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}

/** Whose a new account is: a business one answers whoever writes, a personal one only who the owner accepts. */
export const CHANNEL_LINES = ["business", "personal"] as const;
export type ChannelLine = (typeof CHANNEL_LINES)[number];
/**
 * How a new account starts, the one place each choice is made (DECISIONS.md#d-338): what each line gives someone new, and
 * who answers unless the owner picks somebody else, and whether it may search the web for people. Until the owner finishes it, an account is as strict as a personal one.
 */
export const NEW_ACCOUNT = {
  business: { strangers: "answer", limits: { per_contact_hour: 20, per_account_hour: 0 } },
  personal: { strangers: "ask" },
  answers: "new",
  research: "off",
} as const;

/**
 * What a kind of channel fixes instead of offering, because the choice does not fit how it is used. A chat app (the
 * default) offers everything. Email: the owner types their own addresses (trusted only when their server verified the
 * mail) instead of a code; strangers are never mailed a code, only listed; each mail goes to the account's own chat,
 * never Home, and waits for the answer to the one before it. See DECISIONS.md#d-214
 */
export type ChannelKindRules = {
  /** How the owner marks their own address: a code the account sends them, or typing it. */
  ownerLink: "code" | "address";
  /** "pair" sends strangers no code: they are only listed for the owner to approve. */
  strangersListed: boolean;
  /** Fixed: where the owner's words go (none: the owner picks Home or the account's own chat). */
  ownerThread?: "own";
  /** Fixed: a new message while it works (none: the owner picks). */
  concurrency?: "queue";
  /**
   * What the owner hears of an unreviewed contact's message: all of it (a chat line), or, for mail, only the important
   * ones, as sender, subject and one short line (like a mail app's alert).
   */
  reports: "full" | "important";
  /** Whose a new account of it is until the owner says: the business's, their own, or "owner", one only they write on. */
  line: ChannelLine | "owner";
};
const CHAT_RULES: ChannelKindRules = {
  ownerLink: "code",
  strangersListed: false,
  reports: "full",
  line: "business",
};
const KIND_RULES: Readonly<Record<string, ChannelKindRules>> = {
  email: {
    ownerLink: "address",
    strangersListed: true,
    ownerThread: "own",
    concurrency: "queue",
    reports: "important",
    line: "personal",
  },
  imessage: { ...CHAT_RULES, line: "personal" },
  ntfy: { ...CHAT_RULES, line: "owner" },
};
export const channelKindRules = (type: string): ChannelKindRules => KIND_RULES[type] ?? CHAT_RULES;

/** Minutes a tab of the desktop's browser stays open off screen with no agent or owner using it. */
export const BROWSER_TAB_IDLE_MIN = 10;

/** Quiet hours as they start when the owner turns them on, on any app. */
export const QUIET_HOURS = { from: "22:00", to: "07:30" } as const;

/** Model calls the memory work (capture, dreaming) may make in a day when the owner set none. */
export const DAILY_MEMORY_CALLS = 20;

/** Longest negative prompt an image may carry, saved as a default or given by an agent. */
export const NEGATIVE_PROMPT_MAX = 2000;

/** Maximum UTF-8 document snapshot rendered in the side panel. */
export const DOCUMENT_MAX_BYTES = 400_000;

/** How a contact relates to the owner: it shapes how the agent talks to them. */
export const PERSON_RELATIONS = [
  "partner",
  "family",
  "friend",
  "coworker",
  "client",
  /** Someone who may become a client. */
  "lead",
  "associate",
  "provider",
  "other",
] as const;

/** The super-agent a fresh install starts with. Older installs keep the id theirs was created with. */
export const SUPER_AGENT_ID = "superagent";

/**
 * Names picked at random: a fresh super-agent's (and the setup's dice), and the new names of cloned agents. Short,
 * easy to say in Spanish and English, none twice.
 */
export const AGENT_NAMES = [
  "Nova",
  "Milo",
  "Kira",
  "Lumo",
  "Iris",
  "Zeta",
  "Pipa",
  "Teo",
  "Luma",
  "Bruno",
  "Maya",
  "Coco",
  "Ada",
  "Alba",
  "Aldo",
  "Alma",
  "Ana",
  "Andy",
  "Ari",
  "Arlo",
  "Asha",
  "Axel",
  "Aya",
  "Beto",
  "Bea",
  "Bela",
  "Benji",
  "Blas",
  "Bo",
  "Cami",
  "Cata",
  "Cleo",
  "Coral",
  "Dani",
  "Dara",
  "Dex",
  "Dino",
  "Duna",
  "Echo",
  "Edu",
  "Eli",
  "Ema",
  "Enzo",
  "Eva",
  "Ezra",
  "Fede",
  "Felix",
  "Fina",
  "Flor",
  "Gael",
  "Gala",
  "Gia",
  "Gus",
  "Hana",
  "Hugo",
  "Ian",
  "Ike",
  "Ines",
  "Isa",
  "Ivo",
  "Jade",
  "Jana",
  "Javi",
  "Jazz",
  "Joa",
  "Jude",
  "Juno",
  "Kai",
  "Kaia",
  "Kenji",
  "Kiko",
  "Koa",
  "Lali",
  "Lara",
  "Leo",
  "Lea",
  "Lia",
  "Lino",
  "Lola",
  "Lu",
  "Luca",
  "Luz",
  "Mabel",
  "Mael",
  "Mali",
  "Mara",
  "Mateo",
  "Max",
  "Mia",
  "Mika",
  "Mila",
  "Mimi",
  "Moss",
  "Nahuel",
  "Nani",
  "Nemo",
  "Neo",
  "Nico",
  "Nilo",
  "Nina",
  "Noa",
  "Nora",
  "Olga",
  "Oli",
  "Omar",
  "Otto",
  "Paco",
  "Paz",
  "Pia",
  "Pino",
  "Quin",
  "Rafa",
  "Raia",
  "Remy",
  "Rio",
  "Rita",
  "Rocco",
  "Roma",
  "Romeo",
  "Ruby",
  "Rumi",
  "Saba",
  "Sami",
  "Sara",
  "Sol",
  "Suki",
  "Tadeo",
  "Taia",
  "Tama",
  "Tea",
  "Tina",
  "Tito",
  "Toby",
  "Tomi",
  "Uma",
  "Uri",
  "Vale",
  "Vera",
  "Vico",
  "Vida",
  "Vito",
  "Wally",
  "Wren",
  "Xena",
  "Yago",
  "Yara",
  "Yuki",
  "Yuma",
  "Zack",
  "Zara",
  "Zoe",
  "Zuri",
  "Abril",
  "Amos",
  "Anouk",
  "Bastian",
  "Bianca",
  "Ciro",
  "Dalia",
  "Elio",
  "Emil",
  "Fausto",
  "Flavia",
  "Gino",
  "Greta",
  "Ilan",
  "Indra",
  "Ivan",
  "Joel",
  "Kalu",
  "Lenny",
  "Lior",
  "Lucio",
  "Malena",
  "Marco",
  "Mora",
  "Nacho",
  "Nuria",
  "Orion",
  "Pablo",
  "Pilar",
  "Quique",
  "Reina",
  "Ruben",
  "Selma",
  "Simon",
  "Tarek",
  "Ulises",
  "Valen",
  "Wilma",
  "Yanis",
  "Zaira",
  "Zeno",
  "Alan",
  "Brisa",
  "Carmen",
  "Delfina",
  "Emma",
  "Fiona",
  "Gaspar",
  "Helga",
  "Iker",
  "Julia",
  "Kevin",
  "Lorena",
] as const;

/**
 * A name from AGENT_NAMES at random, none of `avoid` (the current one, or every name the crew already uses) while any
 * is left; past that, a name with a number ("Pia 2").
 */
export function randomAgentName(avoid: string | readonly string[] = []): string {
  const taken = new Set((typeof avoid === "string" ? [avoid] : avoid).map((n) => n.trim().toLowerCase()));
  const pool = AGENT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
  const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)] as T;
  if (pool.length) return pick(pool);
  const base = pick(AGENT_NAMES);
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/** What a pairing QR carries: the core's addresses a device may reach, the one-time code and, maybe, the chat to open. */
export function pairingLink(p: { code: string; urls: readonly string[]; thread?: string }): string {
  const q = new URLSearchParams([["c", p.code], ...p.urls.map((u) => ["u", u] as [string, string])]);
  if (p.thread) q.set("t", p.thread);
  return `apx://pair?${q.toString()}`;
}

/** Most a widget's state may hold, as JSON characters. */
export const SURFACE_STATE_MAX = 64_000;

/**
 * An artifact's file name ends in this, widget or app alike (the kind is in its manifest). `.apxapp` and `.apxext` are
 * kept for the marketplace's packaged apps and extensions. See DECISIONS.md#d-118.
 */
export const ARTIFACT_FILE_EXT = ".apxart";
/** A packed extension (a zip) is sent whole, as base64; it unpacks to at most 50 MB. */
export const EXTENSION_ARCHIVE_EXT = ".apxext";
export const EXTENSION_ARCHIVE_MAX = 20 * 1024 * 1024;

/** How long before an event its reminder comes, in minutes: from 5 up to a week ahead. */
export const CALENDAR_LEAD = { min: 5, max: 7 * 24 * 60, default: 30 } as const;
/** How often, in minutes, an integration's background check looks (Gmail's new mail, Calendar's next events). */
export const CHECK_EVERY = { min: 1, max: 24 * 60, default: 5 } as const;
/** A message's `via` when it was written in, or answered to, APX's panel in Chrome (not a channel's id). */
export const CHROME_VIA = "chrome";
