// Discord through its Gateway (a WebSocket) and REST API, with plain fetch and the platform's WebSocket: no library.
// Direct messages to the bot are read (like Telegram's private chats), and messages in the server rooms the owner
// listed; buttons are message components and a press comes back as an interaction. A message that arrives while the
// socket is down is not redelivered by Discord.
import type { Presentation } from "../domain/channels.ts";
import { errorMessage } from "../errors.ts";
import { causeCode, NEVER_SENT, sleep, splitText } from "./net.ts";
import { HANDLE } from "./rooms.ts";
import {
  type AdapterFactory,
  type AdapterIO,
  type ChannelAdapter,
  ChannelRefused,
  fileName,
  type OutFile,
  SendError,
} from "./types.ts";

const CALL_MS = 20_000;
const UPLOAD_MS = 60_000;
const MAX_BACKOFF_MS = 60_000;
/** Discord's limit for one message's text. */
const MAX_CHARS = 2000;
/** DIRECT_MESSAGES | MESSAGE_CONTENT: DMs to the bot, with their text; GUILD_MESSAGES when it has rooms. */
const INTENTS = (1 << 12) | (1 << 15);
const GUILD_MESSAGES = 1 << 9;

type DcUser = { id: string; username?: string; global_name?: string | null; bot?: boolean; avatar?: string | null };
type DcMessage = {
  id: string;
  channel_id: string;
  guild_id?: string;
  author: DcUser;
  content?: string;
  mentions?: DcUser[];
  mention_roles?: string[];
  referenced_message?: { author?: DcUser } | null;
  message_reference?: { message_id?: string; channel_id?: string };
};
/** `own`: the roles that are the bot's alone, which Discord offers beside it under the same name. */
function mentionsOf(m: DcMessage, me: string | undefined, own: ReadonlySet<string>) {
  const called =
    (Boolean(me) && (m.mentions?.some((u) => u.id === me) || m.referenced_message?.author?.id === me)) ||
    m.mention_roles?.some((id) => own.has(id));
  const others = (m.mentions ?? []).filter((u) => u.id !== me && u.username);
  const handles = new Map(others.map((u) => [u.id, u.username as string]));
  const text = (m.content ?? "")
    .replace(/<@!?(\d+)>/g, (raw, id: string) => (id === me ? "" : handles.has(id) ? `@${handles.get(id)}` : raw))
    .replace(/<@&(\d+)>/g, (raw, id: string) => (own.has(id) ? "" : raw))
    .trim();
  return { called: Boolean(called), others, text };
}

type DcInteraction = {
  id: string;
  token: string;
  type: number;
  channel_id?: string;
  user?: DcUser;
  member?: { user?: DcUser };
  data?: { custom_id?: string };
};
type Frame = { op: number; d?: unknown; s?: number | null; t?: string | null };

/** Text, announcement and forum channels. Posting in a forum creates a topic. */
const ROOM_TYPES = new Set([0, 5, 15]);
const ADMINISTRATOR = 1n << 3n;
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
type DcOverwrite = { id: string; type: number; allow: string; deny: string };
type DcChannel = { id: string; type: number; name?: string; position?: number; permission_overwrites?: DcOverwrite[] };

/**
 * Whether a member may see and write in a channel, as Discord computes it: the server's roles, then the channel's
 * overwrites for @everyone, for the member's roles and for the member.
 */
export function canWrite(
  o: { guild: string; member: string; roles: string[] },
  roles: Array<{ id: string; permissions: string }>,
  overwrites: DcOverwrite[],
): boolean {
  const mine = new Set([o.guild, ...o.roles]);
  let p = roles.filter((r) => mine.has(r.id)).reduce((acc, r) => acc | BigInt(r.permissions), 0n);
  if (p & ADMINISTRATOR) return true;
  const apply = (ows: DcOverwrite[]) => {
    const deny = ows.reduce((acc, w) => acc | BigInt(w.deny), 0n);
    const allow = ows.reduce((acc, w) => acc | BigInt(w.allow), 0n);
    p = (p & ~deny) | allow;
  };
  apply(overwrites.filter((w) => w.id === o.guild));
  apply(overwrites.filter((w) => w.type === 0 && w.id !== o.guild && mine.has(w.id)));
  apply(overwrites.filter((w) => w.type === 1 && w.id === o.member));
  return (p & VIEW_CHANNEL) !== 0n && (p & SEND_MESSAGES) !== 0n;
}

class DcError extends Error {
  readonly status: number;
  readonly retryAfter: number | undefined;
  /** Discord's own error code (10003: Unknown Channel). */
  readonly code: number | undefined;
  constructor(status: number, message: string, retryAfter?: number, code?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
    this.code = code;
  }
}

const UNKNOWN_CHANNEL = 10003;

/** A sender's name as the owner sees it: their display name and @username, short and on one line. */
function nameOf(u: DcUser): string {
  const name = (u.global_name ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, 60);
  const handle = u.username ? `@${u.username}` : `id ${u.id}`;
  return name ? `${name} (${handle})` : handle;
}

/** The people the core resolved, written as @username, become Discord mentions: the only ones the message pings. */
function pings(text: string, mentions: NonNullable<Presentation["mentions"]>): { text: string; users: string[] } {
  if (!mentions.length) return { text, users: [] };
  const byHandle = new Map(mentions.map((p) => [p.handle.toLowerCase(), p.id]));
  const users = new Set<string>();
  const out = text.replace(HANDLE, (raw, handle: string) => {
    const id = byHandle.get(handle.toLowerCase());
    if (!id) return raw;
    users.add(id);
    return `<@${id}>`;
  });
  return { text: out, users: [...users] };
}

export const discordAdapter = ((
  config,
  token,
  urls: { api: string; gateway: string; cdn: string } = {
    api: "https://discord.com/api/v10",
    gateway: "wss://gateway.discord.gg/?v=10&encoding=json",
    cdn: "https://cdn.discordapp.com",
  },
): ChannelAdapter => {
  const ac = new AbortController();
  let socket: WebSocket | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let loop: Promise<void> | undefined;
  /** The bot's own user id, to know when a room message calls it. */
  let me: string | undefined;
  /** The role Discord made for the bot in each server: an @mention of it calls the bot too. */
  const ownRoles = new Set<string>();
  const rolesOf = new Set<string>();
  const rooms = new Set((config.rooms?.rooms ?? []).map((r) => r.id));
  /** Someone's direct channel with the bot, by their user id: a person's address is their id, never that channel's. */
  const dms = new Map<string, string>();
  /** The emoji the bot put on a message (by its id), the last few hundred: Discord takes a reaction off by emoji. */
  const reacted = new Map<string, string>();

  /** The direct channel with a user, opened once (Discord gives back the same one every time). */
  async function openDm(userId: string): Promise<string | undefined> {
    const c = await api<{ id: string }>("POST", "/users/@me/channels", { recipient_id: userId }).catch(() => undefined);
    if (c?.id) dms.set(userId, c.id);
    return c?.id;
  }

  /** Learns the bot's own role in a server, once; a failure is tried again with the next mention. */
  async function learnRole(guild: string): Promise<void> {
    if (rolesOf.has(guild)) return;
    const roles = await api<Array<{ id: string; tags?: { bot_id?: string } }>>("GET", `/guilds/${guild}/roles`);
    for (const r of roles) if (me && r.tags?.bot_id === me) ownRoles.add(r.id);
    rolesOf.add(guild);
  }

  async function api<T>(method: string, route: string, body?: object, timeoutMs = CALL_MS): Promise<T> {
    if (!token) throw new DcError(401, "no bot token");
    const res = await fetch(`${urls.api}${route}`, {
      method,
      headers: { authorization: `Bot ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.any([ac.signal, AbortSignal.timeout(timeoutMs)]),
    });
    return reply<T>(res);
  }

  async function reply<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const j = (await res.json().catch(() => ({}))) as { message?: string; retry_after?: number; code?: number } & T;
    if (!res.ok) throw new DcError(res.status, j.message ?? `HTTP ${res.status}`, j.retry_after, j.code);
    return j as T;
  }

  /** One Gateway session: identify, keep the heartbeat, hand DMs and button presses over until it closes. */
  function session(io: AdapterIO): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(urls.gateway);
      socket = ws;
      let seq: number | null = null;
      let acked = true;
      const send = (f: Frame) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(f));
      ws.addEventListener("message", (msg) => {
        let f: Frame;
        try {
          f = JSON.parse(String(msg.data)) as Frame;
        } catch {
          return;
        }
        if (typeof f.s === "number") seq = f.s;
        if (f.op === 10) {
          const every = (f.d as { heartbeat_interval?: number })?.heartbeat_interval ?? 41_250;
          clearInterval(heartbeat);
          heartbeat = setInterval(() => {
            // No ack since the last beat: the connection is a zombie; a new one is opened.
            if (!acked) return ws.close(4000, "no heartbeat ack");
            acked = false;
            send({ op: 1, d: seq });
          }, every);
          heartbeat.unref?.();
          send({
            op: 2,
            d: {
              token,
              intents: INTENTS | (rooms.size ? GUILD_MESSAGES : 0),
              properties: { os: process.platform, browser: "apx", device: "apx" },
            },
          });
        } else if (f.op === 11) acked = true;
        else if (f.op === 1) send({ op: 1, d: seq });
        else if (f.op === 7 || f.op === 9) ws.close(4000, "reconnect");
        else if (f.op === 0) {
          // An event Discord shaped unexpectedly, or a failure taking it in, costs that one event, never the core.
          try {
            dispatch(f, io);
          } catch (err) {
            io.log?.warn({ event: f.t, err: errorMessage(err, 200) }, "discord event not taken in");
          }
        }
      });
      ws.addEventListener("close", (e) => {
        clearInterval(heartbeat);
        // 4004: the token was refused; anything else is worth another connection.
        if (e.code === 4004) reject(new ChannelRefused("Discord refused the bot token"));
        else if (e.code === 4014) reject(new ChannelRefused("turn on the Message Content intent for the bot"));
        else resolve();
      });
      ws.addEventListener("error", () => {});
    });
  }

  /** One message from a person, handed over. */
  function take(m: DcMessage, io: AdapterIO): void {
    const { called, others, text } = mentionsOf(m, me, ownRoles);
    io.receive({
      external_id: m.id,
      ref: m.id,
      conversation: m.channel_id,
      sender: {
        id: m.author.id,
        name: nameOf(m.author),
        ...(m.author.username ? { handle: m.author.username } : {}),
      },
      text,
      ...(others.length ? { mentions: others.map((u) => ({ id: u.id, handle: u.username as string })) } : {}),
      private: !m.guild_id,
      ...(m.guild_id ? { room: { called } } : {}),
    });
  }

  function dispatch(f: Frame, io: AdapterIO): void {
    if (f.t === "READY") {
      me = (f.d as { user?: DcUser })?.user?.id ?? me;
      io.status("running");
    } else if (f.t === "MESSAGE_CREATE") {
      const m = f.d as DcMessage;
      // Messages from people only, never another bot; in a server, only the rooms the owner listed.
      if (!m?.author?.id || !m.channel_id || m.author.bot || (m.guild_id && !rooms.has(m.channel_id))) return;
      if (io.blocked?.({ id: m.author.id, handle: m.author.username })) return;
      if (!m.guild_id) dms.set(m.author.id, m.channel_id);
      // Which role is the bot's is asked the first time someone mentions one there.
      if (m.guild_id && m.mention_roles?.length && !rolesOf.has(m.guild_id))
        void learnRole(m.guild_id)
          .catch((err) => io.log?.warn({ err: errorMessage(err, 200) }, "discord roles not read"))
          .then(() => take(m, io))
          .catch((err) => io.log?.warn({ event: f.t, err: errorMessage(err, 200) }, "discord event not taken in"));
      else take(m, io);
    } else if (f.t === "INTERACTION_CREATE") {
      const i = f.d as DcInteraction;
      const user = i.user ?? i.member?.user;
      if (i.type !== 3 || !user || !i.channel_id || !i.data?.custom_id) return;
      if (io.blocked?.({ id: user.id, handle: user.username })) return;
      // The press is acknowledged at once and its buttons removed, so it cannot be pressed twice.
      void fetch(`${urls.api}/interactions/${i.id}/${i.token}/callback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: 7, data: { components: [] } }),
        signal: AbortSignal.timeout(CALL_MS),
      }).catch(() => {});
      io.action({ conversation: i.channel_id, sender: { id: user.id, name: nameOf(user) }, data: i.data.custom_id });
    }
  }

  async function run(io: AdapterIO): Promise<void> {
    let backoff = 1000;
    while (!ac.signal.aborted && !io.signal.aborted) {
      const opened = Date.now();
      try {
        await session(io);
      } catch (err) {
        io.status("error", errorMessage(err).slice(0, 200));
        if (err instanceof ChannelRefused) return;
      }
      if (ac.signal.aborted || io.signal.aborted) return;
      io.status("error", "connection to Discord lost; connecting again");
      // A session that lasted a while starts the backoff over.
      if (Date.now() - opened > 60_000) backoff = 1000;
      await sleep(backoff, AbortSignal.any([ac.signal, io.signal]));
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    }
  }

  async function sendText(
    channel: string,
    content: string,
    buttons: Presentation["buttons"],
    replyTo?: string,
    users: string[] = [],
    strictReply = false,
  ): Promise<string> {
    const components = buttons?.length
      ? [
          {
            type: 1,
            components: buttons
              .slice(0, 5)
              .map((b) => ({ type: 2, style: 2, label: b.label.slice(0, 80), custom_id: b.id.slice(0, 100) })),
          },
        ]
      : undefined;
    const r = await api<{ id: string }>("POST", `/channels/${channel}/messages`, {
      content,
      allowed_mentions: { parse: [], ...(users.length ? { users: users.slice(0, 100) } : {}) },
      ...(components ? { components } : {}),
      ...(replyTo ? { message_reference: { message_id: replyTo, fail_if_not_exists: strictReply } } : {}),
    });
    return r.id;
  }

  async function sendFile(channel: string, f: OutFile, replyTo?: string): Promise<string> {
    if (!token) throw new DcError(401, "no bot token");
    const name = fileName(f);
    const form = new FormData();
    form.set(
      "payload_json",
      JSON.stringify({
        attachments: [{ id: 0, filename: name }],
        ...(replyTo
          ? { message_reference: { message_id: replyTo, fail_if_not_exists: true }, allowed_mentions: { parse: [] } }
          : {}),
      }),
    );
    form.set("files[0]", new Blob([new Uint8Array(f.data)], { type: f.mime }), name);
    const res = await fetch(`${urls.api}/channels/${channel}/messages`, {
      method: "POST",
      headers: { authorization: `Bot ${token}` },
      body: form,
      signal: AbortSignal.any([ac.signal, AbortSignal.timeout(UPLOAD_MS)]),
    });
    return (await reply<{ id: string }>(res)).id;
  }

  return {
    caps: { typing: true, buttons: true, reactions: true },
    async start(io) {
      const me = await api<DcUser>("GET", "/users/@me").catch((err: unknown) => {
        throw err instanceof DcError && err.status === 401
          ? new ChannelRefused("Discord refused the bot token: copy it again from the Developer Portal")
          : err;
      });
      loop = run(io);
      // Running once the gateway says READY: a message sent before that would find no one listening.
      return { account: me.username ? `@${me.username}` : config.label, waiting: true };
    },
    async stop() {
      ac.abort();
      clearInterval(heartbeat);
      socket?.close(1000, "stopped");
      await loop?.catch(() => {});
    },
    async roomRequestOpen(source, isNotice) {
      const { conversation, external_id } = source;
      if (!/^\d+$/.test(conversation) || !/^\d+$/.test(external_id) || !rooms.has(conversation)) return false;
      const url = `/channels/${conversation}/messages`;
      try {
        const m = await api<DcMessage>("GET", `${url}/${external_id}`);
        if (m.id !== external_id || m.channel_id !== conversation || m.author?.id !== source.sender.id || m.author.bot)
          return false;
        if (m.mention_roles?.length) {
          const at = await api<{ guild_id?: string }>("GET", `/channels/${conversation}`);
          if (at.guild_id) await learnRole(at.guild_id);
        }
        const { text, called } = mentionsOf(m, me, ownRoles);
        if (text !== source.text || (source.room?.called && !called)) return false;
        const later = await api<DcMessage[]>("GET", `${url}?after=${external_id}&limit=100`);
        // If the available history is incomplete, do not guess whether a reply already exists.
        return (
          Array.isArray(later) &&
          later.length < 100 &&
          !later.some(
            (r) =>
              r.message_reference?.message_id === external_id &&
              (!r.message_reference.channel_id || r.message_reference.channel_id === conversation) &&
              (r.author?.id !== me || !isNotice(r.id)),
          )
        );
      } catch (err) {
        if (err instanceof DcError && [401, 403, 404].includes(err.status)) return false;
        // This was only a read: no write needs to be reconciled before retrying.
        throw new SendError(
          "retry",
          errorMessage(err),
          err instanceof DcError && err.retryAfter ? err.retryAfter * 1000 : undefined,
        );
      }
    },
    async send(conversation, p, files = [], authorize) {
      const { text, users } = pings(p.text, p.mentions ?? []);
      const texts = text.trim() ? splitText(text, MAX_CHARS) : [];
      let channel = p.room_hours ? conversation : (dms.get(conversation) ?? conversation);
      // Only configured rooms need discovery; a person's id must still take the ordinary DM path.
      if (config.rooms?.rooms.some((r) => r.id === conversation)) {
        try {
          const room = await api<DcChannel>("GET", `/channels/${channel}`);
          if (room.type === 15) {
            if (p.room_hours) throw new DcError(400, "Cannot reply inside a Discord forum parent");
            // One atomic request: never create a topic then retry a partial message in its parent forum.
            if (files.length || texts.length !== 1)
              throw new DcError(
                400,
                "Forum topics need text of at most 2000 characters and no files; split the request explicitly",
              );
            const name = text.trim().split(/\r?\n/, 1)[0]?.trim().slice(0, 100);
            if (!name) throw new DcError(400, "A forum topic needs a title on its first line");
            const topic = await api<{ id: string; message?: { id: string } }>("POST", `/channels/${channel}/threads`, {
              name,
              message: {
                content: text,
                allowed_mentions: { parse: [], ...(users.length ? { users: users.slice(0, 100) } : {}) },
              },
            });
            return { external_id: topic.message?.id ?? topic.id };
          }
        } catch (err) {
          throw toSendError(err, 0);
        }
      }
      const steps: Array<() => Promise<string>> = [
        ...texts.map(
          (t, i) => () =>
            sendText(
              channel,
              t,
              i === texts.length - 1 ? p.buttons : undefined,
              i === 0 || p.room_hours ? p.reply_to : undefined,
              users,
              Boolean(p.room_hours),
            ),
        ),
        ...files.map((f) => () => sendFile(channel, f, p.room_hours ? p.reply_to : undefined)),
      ];
      const first = p.skip ?? 0;
      let last: string | undefined;
      for (let i = first; i < steps.length; i++) {
        try {
          authorize?.();
          last = await (steps[i] as () => Promise<string>)();
        } catch (err) {
          // Not a channel: a person's user id (a notice to the owner), written to in their direct channel.
          if (err instanceof SendError) throw err;
          const unknown = err instanceof DcError && err.code === UNKNOWN_CHANNEL;
          const dm =
            !p.room_hours && i === first && unknown && channel === conversation
              ? await openDm(conversation)
              : undefined;
          if (dm) {
            channel = dm;
            i--;
            continue;
          }
          const failure = toSendError(err, i - first);
          // A retried room answer must not mistake its own partial reply for a human resolution or replay it.
          if (p.room_hours && i > first && failure.kind === "retry") throw new SendError("uncertain", failure.message);
          throw failure;
        }
      }
      return last === undefined ? {} : { external_id: last };
    },
    async typing(conversation) {
      await api("POST", `/channels/${dms.get(conversation) ?? conversation}/typing`, undefined, 8000);
    },
    async react(conversation, ref, emoji) {
      // Any Unicode emoji: the bot's own reaction is one per emoji, so the one it put before comes off.
      const at = `/channels/${dms.get(conversation) ?? conversation}/messages/${ref}/reactions`;
      const before = reacted.get(ref);
      if (emoji) await api("PUT", `${at}/${encodeURIComponent(emoji)}/@me`, undefined, 8000);
      if (before && before !== emoji) await api("DELETE", `${at}/${encodeURIComponent(before)}/@me`, undefined, 8000);
      reacted.delete(ref);
      if (emoji) reacted.set(ref, emoji);
      if (reacted.size > 500) reacted.delete(reacted.keys().next().value as string);
    },
    async rooms() {
      const self = me ?? (await api<DcUser>("GET", "/users/@me")).id;
      const guilds = await api<Array<{ id: string; name: string }>>("GET", "/users/@me/guilds");
      const found = await Promise.all(
        guilds.slice(0, 20).map(async (g) => {
          const [channels, roles, member] = await Promise.all([
            api<DcChannel[]>("GET", `/guilds/${g.id}/channels`),
            api<Array<{ id: string; permissions: string }>>("GET", `/guilds/${g.id}/roles`),
            api<{ roles: string[] }>("GET", `/guilds/${g.id}/members/${self}`),
          ]);
          const who = { guild: g.id, member: self, roles: member.roles };
          return channels
            .filter((c) => ROOM_TYPES.has(c.type))
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
            .map((c) => ({
              id: c.id,
              name: c.name ?? c.id,
              server: g.name,
              writable: canWrite(who, roles, c.permission_overwrites ?? []),
            }));
        }),
      );
      return found.flat();
    },
    async avatar(userId) {
      const u = await api<DcUser>("GET", `/users/${userId}`);
      if (!u.avatar) return undefined;
      const res = await fetch(`${urls.cdn}/avatars/${u.id}/${u.avatar}.png?size=128`, {
        signal: AbortSignal.timeout(CALL_MS),
      });
      return res.ok ? { mime: "image/png", data: Buffer.from(await res.arrayBuffer()) } : undefined;
    },
  };
}) satisfies (
  ...args: [...Parameters<AdapterFactory>, { api: string; gateway: string; cdn: string }?]
) => ChannelAdapter;

function toSendError(err: unknown, sent: number): SendError {
  const msg = errorMessage(err);
  if (err instanceof DcError) {
    if (err.status === 429) return new SendError("retry", msg, (err.retryAfter ?? 5) * 1000, sent);
    if (err.status >= 500) return new SendError("uncertain", msg);
    return new SendError(sent ? "uncertain" : "fatal", msg);
  }
  const code = causeCode(err);
  if (code && NEVER_SENT.has(code)) return new SendError("retry", msg, undefined, sent);
  return new SendError("uncertain", msg);
}
