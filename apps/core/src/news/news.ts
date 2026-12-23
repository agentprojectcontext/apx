// Release news told by the super-agent: once per entry, only the entries that apply to this owner, in one short
// message in its voice and the owner's language, on their preferred channel. A release with nothing that applies costs
// no model call; a fresh install is told nothing. See rules/DECISIONS.md#d-117
import fs from "node:fs";
import { buttonId } from "../channels/notices.ts";
import type { StoreSize } from "../db/db.ts";
import { postAgentWords } from "../domain/agent-words.ts";
import type { Presentation } from "../domain/channels.ts";
import { ownerTimeZone } from "../domain/owner.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { lastTalk } from "../engine/last-talk.ts";
import type { Log } from "../log.ts";
import type { Llm } from "../providers/llm.ts";
import { compareVersions } from "../release-notes.ts";
import { NEWS, type NewsEntry, newsFacts } from "./entries.ts";

/** The entries already told (or known from the start), as a JSON list of ids. */
const SEEN_KEY = "news_seen";
/** Entries offered when what they are about was turned on (offer), as a JSON list of ids: each once. */
const OFFERED_KEY = "news_offered";
/** Buttons under one message: more would be a menu, not a suggestion. */
const MAX_ACTIONS = 3;
/** A few sentences: the deadline and the cap keep a slow or chatty model from holding the boot's work. */
const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_TOKENS = 400;
const MAX_CHARS = 1200;

type Words = { en: string; es: string };

export type NewsItem = {
  id: string;
  since: string;
  title: Words;
  about: Words;
  seen: boolean;
  applies: boolean;
  actions: { label: Words; prompt: string }[];
};

export type NewsTold = {
  told: string[];
  /** The home chat the message was posted in; absent when nothing was told. */
  thread?: string;
  /** A channel (or the phone) took it; false: only the app has it. */
  sent: boolean;
  /** Written by the model; false: the plain English text (no API model for the super-agent). */
  voiced: boolean;
};

export function createNews(deps: {
  store: Store;
  llm: Llm;
  /** The API models the super-agent's turns go to (never a CLI), then the auxiliary one. */
  models: (agentId: string) => string[];
  notifyOwner: (body: Presentation, threadId: string, messageId: string) => boolean;
  log: Log;
  /** APX's own entries unless a test brings its own. */
  entries?: readonly NewsEntry[];
  timeoutMs?: number;
  /** A Hermes home folder: when it is there, moving from Hermes is told. */
  hermesHome?: string;
  /** The chats' database size: a big one that keeps its free space is told how to compact it. */
  storeSize?: () => StoreSize;
  /** APX's voice is on but its speech or hearing models are missing here. */
  voiceMissing?: () => boolean;
  googlePhone?: () => boolean;
}) {
  const { store, log } = deps;
  const entries = deps.entries ?? NEWS;
  const facts_ = () => ({
    googlePhone: deps.googlePhone?.() ?? false,
    ...newsFacts(store, {
      hermes: !!deps.hermesHome && fs.existsSync(deps.hermesHome),
      ...(deps.storeSize ? { storeSize: deps.storeSize() } : {}),
      ...(deps.voiceMissing ? { voiceMissing: deps.voiceMissing() } : {}),
    }),
  });
  const ac = new AbortController();
  let running: Promise<unknown> = Promise.resolve();

  const idsOf = (key: string): Set<string> | undefined => {
    const raw = store.settings.get(key);
    if (raw === undefined) return undefined;
    try {
      const ids: unknown = JSON.parse(raw);
      return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  };
  const seenIds = () => idsOf(SEEN_KEY);
  const mark = (key: string, ids: Iterable<string>) =>
    store.settings.set(key, JSON.stringify([...new Set([...(idsOf(key) ?? []), ...ids])]));
  const markSeen = (ids: Iterable<string>) => mark(SEEN_KEY, ids);

  function list(): NewsItem[] {
    const seen = seenIds() ?? new Set();
    const facts = facts_();
    return entries.map((e) => ({
      id: e.id,
      since: e.since,
      title: e.title,
      about: e.about,
      seen: seen.has(e.id),
      applies: e.applies(facts),
      actions: e.actions.map((a) => ({ label: a.label, prompt: a.prompt })),
    }));
  }

  /** One at a time: a boot's telling and a replay never write two messages for the same entries. */
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = running.then(work, work);
    running = next.catch(() => {});
    return next;
  }

  /**
   * At start: a fresh install (nothing said yet) knows every entry as a capability and is told none; an install that
   * was already on an entry's release when news began knows it too. Then the unseen entries that apply are told.
   */
  function atBoot(previousRelease?: string): Promise<NewsTold> {
    return serial(async () => {
      if (!seenIds()) {
        if (!store.messages.anyFromOwner()) {
          markSeen(entries.map((e) => e.id));
          return { told: [], sent: false, voiced: false };
        }
        markSeen(
          previousRelease ? entries.filter((e) => compareVersions(e.since, previousRelease) <= 0).map((e) => e.id) : [],
        );
      }
      return deliver(pending());
    });
  }

  const pending = () => {
    const seen = seenIds() ?? new Set();
    const facts = facts_();
    return entries.filter((e) => !seen.has(e.id) && e.applies(facts));
  };

  /** Tells these entries now (seen or not, applying or not: a replay), else the unseen ones that apply. */
  function tell(ids?: string[]): Promise<NewsTold> {
    return serial(async () => {
      if (!ids?.length) return deliver(pending());
      const unknown = ids.filter((id) => !entries.some((e) => e.id === id));
      if (unknown.length) throw new Error(`no such news: ${unknown.join(", ")}`);
      return deliver(entries.filter((e) => ids.includes(e.id)));
    });
  }

  /**
   * Offers one entry once, when the owner turns on what it is about (research): a fresh install knows every entry
   * from the start, so the seen list alone would never tell it. Told already at a start, it is not offered again.
   */
  function offer(id: string): Promise<NewsTold> {
    return serial(async () => {
      const entry = entries.find((e) => e.id === id);
      if (!entry || idsOf(OFFERED_KEY)?.has(id)) return { told: [], sent: false, voiced: false };
      return deliver([entry], true);
    });
  }

  /** `offered`: told because the owner just turned it on, not because APX was updated. */
  async function deliver(told: NewsEntry[], offered = false): Promise<NewsTold> {
    if (!told.length) return { told: [], sent: false, voiced: false };
    const boss = store.agents.list().find((a) => a.kind === "secretary");
    const home = store.threads.get(HOME_THREAD_ID);
    if (!boss || !home) return { told: [], sent: false, voiced: false };
    const lang = store.settings.get("owner_language") || "es";
    const actions = told.length === 1 ? (told[0]?.actions ?? []) : told.flatMap((e) => e.actions.slice(0, 1));
    const shown = actions.slice(0, MAX_ACTIONS);
    const talk = lastTalk(store, home, new Date(), ownerTimeZone(store));
    const voiced = await voice(boss, told, lang, actions.length - shown.length, talk, offered);
    const text =
      voiced ??
      plainText(
        told,
        shown.map((a) => a.label.en),
      );
    const messageId = postAgentWords(store, {
      thread_id: home.id,
      agent_id: boss.id,
      text,
      note: `<system_note>\n${offered ? "The owner just turned this on; you offered what you can do with it now" : "APX was updated; you told the owner what is new for them"}.\n</system_note>`,
      unread: true,
    });
    const buttons = shown.map((a) => {
      const entry = told.find((e) => e.actions.includes(a));
      return { id: buttonId.news(entry?.id ?? "", entry?.actions.indexOf(a) ?? 0), label: labelOf(a, lang) };
    });
    const sent = deps.notifyOwner({ text, ...(buttons.length ? { buttons } : {}) }, home.id, messageId);
    // Posted in the app either way: the owner has it, so it is not told again.
    markSeen(told.map((e) => e.id));
    mark(
      OFFERED_KEY,
      told.map((e) => e.id),
    );
    log.info({ news: told.map((e) => e.id), sent, voiced: voiced !== undefined }, "release news told");
    return { told: told.map((e) => e.id), thread: home.id, sent, voiced: voiced !== undefined };
  }

  /**
   * The super-agent's own words: one model call, no tools, a capped answer. Undefined when it has no API model;
   * a failing call throws, so nothing is marked seen and the next start tries again.
   */
  async function voice(
    boss: { id: string; name: string; personality?: string | undefined },
    told: NewsEntry[],
    lang: string,
    moreActions: number,
    talk: string | undefined,
    offered: boolean,
  ): Promise<string | undefined> {
    const models = deps.models(boss.id);
    if (!models.length) return undefined;
    const signal = AbortSignal.any([ac.signal, AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS)]);
    const r = await deps.llm.complete({
      models,
      messages: [
        { role: "system", content: voicePrompt(boss) },
        { role: "user", content: newsInput(told, lang, moreActions, talk, offered) },
      ],
      tools: [],
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      signal,
    });
    if (r.usage) store.auxCalls.add({ purpose: "news", thread_id: HOME_THREAD_ID }, r.model, r.usage);
    const out = typeof r.message.content === "string" ? r.message.content.trim() : "";
    if (!out) throw new Error("the model wrote nothing");
    return out.slice(0, MAX_CHARS);
  }

  return {
    list,
    atBoot,
    tell,
    offer,
    stop: async () => {
      ac.abort(new Error("shutting down"));
      await running.catch(() => {});
    },
  };
}

export type News = ReturnType<typeof createNews>;

const labelOf = (a: NewsEntry["actions"][number], lang: string) => (lang === "es" ? a.label.es : a.label.en);

const voicePrompt = (boss: { name: string; personality?: string | undefined }) =>
  `You are ${boss.name}, the owner's assistant in APX, the app you run in.${boss.personality ? ` Your personality: ${boss.personality}` : ""}`;

/** A few hundred characters: what is new for this owner, and how the message should read. */
function newsInput(told: NewsEntry[], lang: string, moreActions: number, talk?: string, offered = false): string {
  const items = told.map((e) => `- ${e.text}`).join("\n");
  const offers = told
    .flatMap((e) => (told.length === 1 ? e.actions : e.actions.slice(0, 1)))
    .slice(0, MAX_ACTIONS)
    // The buttons under the message read in the owner's language; the offer names them the same way.
    .map((a) => `"${labelOf(a, lang)}"`)
    .join(", ");
  return [
    offered
      ? "The owner just turned this on. What you can now do for them:"
      : "APX was updated. What is new that you can now do for the owner:",
    items,
    `Write them one or two short sentences in your voice, in their language (${lang}): the one thing that matters most to them in **bold** (the only Markdown), then offer: ${offers}.${told.length > 1 ? " Do not list the rest: say the whole list is in Help › What's new." : ""}${moreActions > 0 ? ` Mention there are ${moreActions} more things you can show them.` : ""} They can pick one or just answer you. Write only the message.`,
    talk ? `[last talk] ${talk}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Without a model: the first entry in bold, the rest counted (Help › What's new has them), in English. */
function plainText(told: NewsEntry[], offers: string[]): string {
  const [first, ...rest] = told;
  const more = rest.length ? ` (and ${rest.length} more in Help › What's new)` : "";
  return `APX has something new for you: **${first?.title.en ?? ""}**${more}.${offers.length ? ` Want me to: ${offers.join(", or ")}? Just answer me.` : ""}`;
}
