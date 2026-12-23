// The owner's blocked list at the entry of every channel kind (DECISIONS.md#d-323): someone blocked before they ever
// wrote, typed in another spelling than the one they come with, leaves nothing behind. Each channel answers anyone,
// the most open setting there is, and somebody else writing right after them is answered: the channel itself works.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import type { ChannelType } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { manualTimers, waitFor } from "../testkit/platform.ts";
import { discordAdapter } from "./discord.ts";
import { emailAdapter } from "./email.ts";
import { fakeMatrix, fakeMattermost, fakeSignal } from "./fake-bridges.test-support.ts";
import { fakeDiscord } from "./fake-discord.test-support.ts";
import { fakeImap, fakeSmtp, mail } from "./fake-email.test-support.ts";
import { fakeGoogleChat } from "./fake-googlechat.test-support.ts";
import { messagesDb } from "./fake-imessage.test-support.ts";
import { fakeIrc, fakeTwitch } from "./fake-irc.test-support.ts";
import { fakeLine } from "./fake-line.test-support.ts";
import { fakeNextcloud } from "./fake-nextcloud.test-support.ts";
import { fakeSlack } from "./fake-slack.test-support.ts";
import { fakeTeams } from "./fake-teams.test-support.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { fakeTwilio } from "./fake-twilio.test-support.ts";
import { fakeWhatsApp } from "./fake-whatsapp.test-support.ts";
import { googlechatAdapter } from "./googlechat.ts";
import { imessageAdapter } from "./imessage.ts";
import { ircAdapter } from "./irc.ts";
import { lineAdapter } from "./line.ts";
import { matrixAdapter } from "./matrix.ts";
import { mattermostAdapter } from "./mattermost.ts";
import { nextcloudAdapter } from "./nextcloud.ts";
import { signalAdapter } from "./signal.ts";
import { slackAdapter } from "./slack.ts";
import { smsAdapter } from "./sms.ts";
import { teamsAdapter } from "./teams.ts";
import { telegramAdapter } from "./telegram.ts";
import { twitchAdapter } from "./twitch.ts";
import type { AdapterFactory, HookRequest } from "./types.ts";
import { whatsappAdapter } from "./whatsapp.ts";

type Env = Awaited<ReturnType<typeof startCore>>;
/** One simulated channel: how the blocked person and somebody else write on it, and what went out to the first. */
type Sim = {
  adapter: (home: () => string) => AdapterFactory;
  token?: string;
  settings?: Record<string, unknown>;
  /** The blocked person's address as the owner types it. */
  typed: string;
  blocked: (text: string, env: Env) => void;
  other: (text: string, env: Env) => void;
  sent: () => number;
  /** Something the channel needs once it is set (a QR scanned, a group joined). */
  ready?: (env: Env) => Promise<void> | void;
  /** Files it fetched, where the kind downloads what people send. */
  fetched?: () => number;
  close?: () => Promise<unknown>;
};

const hook = (env: Env, req: HookRequest) => void env.core.channels.webhook("ch", req);
const bridge = async (
  fake: typeof fakeMatrix,
  adapter: AdapterFactory,
  typed: string,
  who = "mallory",
): Promise<Sim> => {
  const f = await fake();
  return {
    adapter: () => adapter,
    token: f.secret,
    typed,
    blocked: (text) => f.message(who, text),
    other: (text) => f.message("ana", text),
    sent: () => f.sentTo(who).length,
    close: f.close,
  };
};
const PNG = Buffer.from("not really a picture");

const KINDS: Partial<Record<ChannelType, () => Promise<Sim>>> = {
  telegram: async () => {
    const tg = await fakeTelegram("123456:TEST-blocks");
    const mallory = { id: 6601, name: "Mallory", username: "Mallory_X" };
    return {
      adapter: () => (c, s) => telegramAdapter(c, s, tg.url),
      token: "123456:TEST-blocks",
      typed: "https://t.me/mallory_x",
      blocked: (text) => {
        tg.message(mallory, text);
        // The first message told their id, so a file that comes without the username is dropped too.
        tg.attachment(mallory, { bytes: PNG, mime: "image/png", caption: text });
      },
      other: (text) => tg.message({ id: 6602, name: "Ana" }, text),
      sent: () => tg.messagesTo(mallory.id).length,
      fetched: () => tg.downloads.length,
      close: tg.close,
    };
  },
  whatsapp: async () => {
    const wa = fakeWhatsApp();
    // They come under a private id, with the number beside it; the owner typed the number without its 9.
    const mallory = { phone: "5491155550001@s.whatsapp.net", lid: "200000000000001@lid", name: "Mallory" };
    return {
      adapter: (home) => () => whatsappAdapter({ dir: path.join(home(), "wa"), lib: async () => wa.lib }),
      typed: "+54 11 5555-0001",
      ready: async (env) => {
        const qr = async () => Boolean((await env.client.call("channels.list", {})).channels[0]?.qr);
        await waitFor(qr, "a linking code");
        wa.scan();
      },
      blocked: (text) => {
        wa.message(mallory, text);
        wa.message(mallory, text, { noAlt: true });
      },
      other: (text) => void wa.message({ phone: "5491155550002@s.whatsapp.net", name: "Ana" }, text),
      sent: () => wa.sent.filter((s) => s.jid === mallory.phone || s.jid === mallory.lid).length,
    };
  },
  discord: async () => {
    const dc = await fakeDiscord("MTIzNDU2.fake.discord-token");
    const mallory = { id: "660000000000000001", name: "mallory" };
    return {
      adapter: () => (c, s) => discordAdapter(c, s, dc.urls),
      token: "MTIzNDU2.fake.discord-token",
      typed: mallory.id,
      blocked: (text) => dc.message(mallory, text),
      other: (text) => dc.message({ id: "660000000000000002", name: "Ana" }, text),
      sent: () => dc.messagesTo(dc.dm(mallory.id)).length,
      close: dc.close,
    };
  },
  slack: async () => {
    const tokens = { bot: "xoxb-1-fake-bot", app: "xapp-1-fake-app" };
    const sl = await fakeSlack(tokens);
    return {
      adapter: () => (c, s) => slackAdapter(c, s, sl.api),
      token: `${tokens.app} ${tokens.bot}`,
      typed: "u0mallory1",
      blocked: (text) => sl.message({ id: "U0MALLORY1" }, text),
      other: (text) => sl.message({ id: "U222" }, text),
      sent: () => sl.messagesTo(sl.dm("U0MALLORY1")).length,
      close: sl.close,
    };
  },
  signal: () => bridge(fakeSignal, signalAdapter, "+1 212 555 6601", "+12125556601"),
  matrix: () => bridge(fakeMatrix, matrixAdapter, "@Mallory:Example.org"),
  mattermost: () => bridge(fakeMattermost, mattermostAdapter, "@Mallory"),
  googlechat: async () => {
    const gc = await fakeGoogleChat();
    return {
      adapter: () => (c, s) => googlechatAdapter(c, s, { pubsub: gc.base, chat: gc.base }),
      token: gc.secret,
      typed: "1234567890",
      blocked: (text) => void gc.message("1234567890", text),
      other: (text) => void gc.message("ana", text),
      sent: () => gc.sentTo("1234567890").length,
      close: gc.close,
    };
  },
  line: async () => {
    const line = await fakeLine();
    const mallory = `U${"c".repeat(32)}`;
    const ana = `U${"b".repeat(32)}`;
    line.person(mallory, "Mallory");
    line.person(ana, "Ana");
    return {
      adapter: (home) => (c, s) => {
        const a = lineAdapter(c, s, { dir: path.join(home(), "line"), api: line.api, dataApi: line.api });
        return { ...a, start: (io) => a.start({ ...io, hookUrl: () => "https://acme.example/hooks/ch" }) };
      },
      token: line.secret,
      typed: mallory.toUpperCase(),
      blocked: (text, env) => hook(env, line.hook([line.text(mallory, text), line.image(mallory, PNG)])),
      other: (text, env) => hook(env, line.hook([line.text(ana, text)])),
      sent: () => line.sentTo(mallory).length + line.loading.filter((x) => JSON.stringify(x).includes(mallory)).length,
      close: line.close,
    };
  },
  teams: async () => {
    const tm = await fakeTeams();
    return {
      adapter: (home) => (c, s) => {
        const at = { dir: path.join(home(), "teams"), openid: `${tm.base}/openid`, login: tm.base };
        const a = teamsAdapter(c, s, at);
        return { ...a, start: (io) => a.start({ ...io, hookUrl: () => "https://acme.example/hooks/ch" }) };
      },
      token: tm.secret,
      typed: "29:Mallory",
      blocked: (text, env) => hook(env, tm.request(tm.message("mallory", text))),
      other: (text, env) => hook(env, tm.request(tm.message("ana", text))),
      sent: () => tm.sentTo("mallory").length,
      close: tm.close,
    };
  },
  irc: async () => {
    const irc = await fakeIrc({});
    return {
      adapter: () => ircAdapter,
      token: `${irc.url} apxbot`,
      typed: "Mallory",
      blocked: (text) => {
        irc.message("mallory", text, { account: "mal" });
        // Another nick, the same signed-in account.
        irc.message("somebody_else", text, { account: "mal" });
      },
      other: (text) => irc.message("ana", text),
      sent: () => irc.sentTo("mallory").length + irc.sentTo("somebody_else").length,
      close: irc.close,
    };
  },
  twitch: async () => {
    const channel = "#acme_stream";
    const tw = await fakeTwitch(channel);
    return {
      adapter: () => (c, s) => twitchAdapter(c, s, tw.url),
      token: `apxbot oauth:${tw.token} ${channel}`,
      settings: { rooms: openRoom(channel) },
      typed: "https://www.twitch.tv/Mallory",
      blocked: (text) => void tw.message("mallory", `@apxbot ${text}`),
      other: (text) => void tw.message("ana", `@apxbot ${text}`),
      sent: () => tw.sent.filter((x) => JSON.stringify(x).toLowerCase().includes("mallory")).length,
      close: tw.close,
    };
  },
  nextcloud: async () => {
    const nc = await fakeNextcloud();
    return {
      adapter: (home) => (c, s) => nextcloudAdapter(c, s, { dir: path.join(home(), "nc"), roomsEveryMs: 100 }),
      token: nc.secret,
      typed: "Mallory",
      blocked: (text) => void nc.message("mallory", text),
      other: (text) => void nc.message("ana", text),
      sent: () => nc.sentTo(nc.dm("mallory")).length,
      close: nc.close,
    };
  },
  sms: async () => {
    const tw = await fakeTwilio();
    return {
      adapter: (home) => (c, s) => smsAdapter(c, s, { dir: path.join(home(), "sms"), api: tw.api, pollMs: 50 }),
      token: tw.secret,
      typed: "+1 (212) 555-6601",
      blocked: (text) => void tw.message("+12125556601", text),
      other: (text) => void tw.message("+15550006602", text),
      sent: () => tw.sentTo("+12125556601").length,
      close: tw.close,
    };
  },
  imessage: async () => {
    const sent: string[] = [];
    let add: ReturnType<typeof messagesDb>;
    const file = (home: string) => path.join(home, "chat.db");
    return {
      adapter: (home) => (c, s) => {
        add ??= messagesDb(file(home()));
        return imessageAdapter(c, s, {
          dir: path.join(home(), "im"),
          db: file(home()),
          pollMs: 30,
          platform: "darwin",
          send: async (to) => void sent.push(to),
        });
      },
      typed: "Mallory+shop@Example.net",
      blocked: (text) => add("mallory@example.net", text),
      other: (text) => add("+15550006602", text),
      sent: () => sent.filter((to) => to.includes("mallory")).length,
    };
  },
  email: async () => {
    const user = "reader@example.org";
    const imap = await fakeImap({ user, pass: "test-mail-password" });
    const smtp = await fakeSmtp({ user, pass: "test-mail-password" });
    const from = (name: string, address: string) => (text: string) =>
      void imap.deliver(mail({ from: `${name} <${address}>`, to: user, subject: text, text }).raw);
    return {
      adapter: (home) => (c, s) => emailAdapter(c, s, { dir: path.join(home(), "mail") }),
      token: "test-mail-password",
      settings: {
        email: {
          address: user,
          imap: { host: "127.0.0.1", port: imap.port, tls: "none" },
          smtp: { host: "127.0.0.1", port: smtp.port, tls: "none" },
        },
      },
      typed: "@Mallory.example",
      blocked: from("Mallory", "news@shop.mallory.example"),
      other: from("Ana", "ana@example.org"),
      sent: () => smtp.sent.filter((m) => JSON.stringify(m).includes("mallory")).length,
      close: async () => {
        await imap.close();
        await smtp.close();
      },
    };
  },
};

const openRoom = (id: string) => ({
  rooms: [{ id, name: id, mode: "mention" as const }],
  names: [],
  owner_only: false,
  knowledge: "",
  rules: "",
  reply_when: "",
  limits: { user_cooldown_s: 0, room_replies_per_hour: 30, checks_per_hour: 120 },
});

/** What each message in the core's inbox says, as stored. */
function inboxOf(home: string): string[] {
  const out: string[] = [];
  for (const f of fs.readdirSync(home, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !f.name.endsWith(".db")) continue;
    const db = new DatabaseSync(path.join(f.parentPath, f.name), { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'channel_inbox'").get())
        for (const r of db.prepare("SELECT payload FROM channel_inbox").all()) out.push(String(r.payload));
    } finally {
      db.close();
    }
  }
  return out;
}

/** Where these words were written under the core's folder: any table of the database, or any file. */
function traces(home: string, words: string, skip: string[]): string[] {
  const found: string[] = [];
  const files = fs.readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  for (const f of files) {
    const full = path.join(f.parentPath, f.name);
    if (skip.some((s) => f.name.startsWith(s)) || /\.db(-wal|-shm)?$/.test(f.name)) continue;
    if (fs.readFileSync(full).includes(words)) found.push(full);
  }
  for (const f of files.filter((x) => x.name.endsWith(".db") && !skip.includes(x.name))) {
    const db = new DatabaseSync(path.join(f.parentPath, f.name), { readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
      for (const { name } of tables) {
        const rows = db.prepare(`SELECT * FROM "${name}"`);
        rows.setReadBigInts(true);
        const text = JSON.stringify(rows.all(), (_k, v) => (typeof v === "bigint" ? String(v) : v));
        if (text.includes(words)) found.push(name);
      }
    } finally {
      db.close();
    }
  }
  return found;
}

describe("someone blocked before they wrote leaves nothing on any kind of channel", { concurrency: 4 }, () => {
  for (const [type, open] of Object.entries(KINDS) as Array<[ChannelType, () => Promise<Sim>]>)
    test(type, async () => {
      const sim = await open();
      const llm = scriptedLlm(() => say("Hello from Acme"));
      const timers = manualTimers();
      let env: Env | undefined;
      let home = "";
      const factory: AdapterFactory = (c, s) => sim.adapter(() => home)(c, s);
      try {
        env = await startCore({ llm, roomTimers: timers, channelAdapters: { [type]: factory } });
        home = env.home;
        const { client, core } = env;
        const status = async () => (await client.call("channels.list", {})).channels[0];
        await client.call("channels.set", {
          id: "ch",
          channel: { type, agent_id: "superagent", strangers: "answer", ...sim.settings } as never,
          ...(sim.token ? { token: sim.token } : {}),
        });
        await sim.ready?.(env);
        await waitFor(async () => ["running", "waiting"].includes((await status())?.status ?? ""), "running");
        const added = await client.call("channels.block", { channel: "ch", addresses: [sim.typed] });
        assert.deepEqual(added.refused, []);

        sim.blocked("words-from-mallory", env);
        const dropped = async () => (await client.call("channels.blocks", { channel: "ch" })).blocks[0]?.dropped ?? 0;
        await waitFor(async () => (await dropped()) > 0, "dropped and counted");
        sim.other("words-from-ana", env);
        await waitFor(() => {
          // A room answers once the talk pauses.
          timers.tick(60_000);
          return JSON.stringify(llm.calls).includes("words-from-ana");
        }, "anybody else is answered");

        assert.ok(!JSON.stringify(llm.calls).includes("words-from-mallory"), "no turn read it");
        assert.equal(sim.sent(), 0, "nothing was answered");
        assert.equal(sim.fetched?.() ?? 0, 0, "no file was fetched");
        const names = core.store.persons.list().map((p) => p.name.toLowerCase());
        assert.ok(!names.some((n) => n.includes("mallory")), `no contact: ${names.join(", ")}`);
        assert.deepEqual(core.store.channels.pairing.open(), [], "no request to talk");
        const { notifications } = await client.call("notifications.list", {});
        assert.ok(!JSON.stringify(notifications).toLowerCase().includes("mallory"), "no notice");
        const inbox = inboxOf(env.home);
        assert.ok(inbox.length > 0, "the other person's message is there");
        assert.deepEqual(
          inbox.filter((x) => !x.includes("words-from-ana")),
          [],
          "not one row of the blocked person's",
        );
        assert.deepEqual(traces(env.home, "words-from-mallory", ["chat.db"]), [], "their words are kept nowhere");
      } finally {
        await env?.core.close();
        await sim.close?.();
        await env?.cleanup();
      }
    });
});
