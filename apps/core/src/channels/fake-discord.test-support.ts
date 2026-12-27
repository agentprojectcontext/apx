// Discord on localhost for tests: the REST API the bot calls and a Gateway socket that says hello, takes the bot's
// identify and heartbeats, and dispatches the direct messages and button presses a test makes up.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

type Sent = { method: string; route: string; body: Record<string, unknown> };

export async function fakeDiscord(token: string) {
  const sent: Sent[] = [];
  const identified: Array<{ intents: number }> = [];
  /** Answers to force on the next calls of a route (method + path), in order. */
  const failures = new Map<string, Array<{ status: number; body: object }>>();
  const beforeReply = new Map<string, () => Promise<void>>();
  let nextId = 900;
  let seq = 0;
  let nextDm = 5000;
  const dmOf = new Map<string, string>();
  const history = new Map<string, { id: string; channel_id: string }>();
  /** The one server the bot is in: its text channels and roles (the bot has the role "bots", which may write). */
  const guild = {
    id: "7000",
    name: "Acme",
    channels: [] as Array<{
      id: string;
      name: string;
      type: number;
      permission_overwrites?: Array<{ id: string; type: number; allow: string; deny: string }>;
    }>,
    roles: [
      { id: "7000", permissions: String(1 << 10) },
      { id: "7001", permissions: String((1 << 10) | (1 << 11)), tags: { bot_id: "1" } },
      { id: "7002", permissions: "0", tags: { bot_id: "9" } },
    ],
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", async () => {
      const route = (req.url ?? "").replace(/^\/api\/v10/, "");
      const reply = (status: number, j?: object) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(j ? JSON.stringify(j) : undefined);
      };
      // Interaction callbacks carry their own token, not the bot's.
      if (route.startsWith("/interactions/")) {
        sent.push({ method: "callback", route, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
        return reply(204);
      }
      if (req.headers.authorization !== `Bot ${token}`) return reply(401, { message: "401: Unauthorized", code: 0 });
      const key = `${req.method} ${route}`;
      const hold = beforeReply.get(key);
      if (hold) {
        beforeReply.delete(key);
        await hold();
      }
      const forced = failures.get(`${req.method} ${route}`)?.shift();
      if (forced) return reply(forced.status, forced.body);
      if (req.method === "GET" && route === "/users/@me") return reply(200, { id: "1", username: "apx_test_bot" });
      if (req.method === "GET" && route === "/users/@me/guilds")
        return reply(200, [{ id: guild.id, name: guild.name }]);
      if (req.method === "GET" && route.startsWith("/users/")) return reply(200, { id: route.slice(7), avatar: null });
      if (req.method === "GET" && route === `/guilds/${guild.id}/channels`) return reply(200, guild.channels);
      if (req.method === "GET" && route === `/guilds/${guild.id}/roles`) return reply(200, guild.roles);
      if (req.method === "GET" && route.startsWith(`/guilds/${guild.id}/members/`))
        return reply(200, { roles: ["7001"] });
      const lookup = /^\/channels\/([^/]+)$/.exec(route);
      if (req.method === "GET" && lookup)
        return reply(200, guild.channels.find((c) => c.id === lookup[1]) ?? { id: lookup[1], type: 0 });
      const original = /^\/channels\/(\d+)\/messages\/(\d+)$/.exec(route);
      if (req.method === "GET" && original) {
        const m = history.get(original[2] ?? "");
        return m && m.channel_id === original[1] ? reply(200, m) : reply(404, { message: "Unknown Message" });
      }
      const after = /^\/channels\/(\d+)\/messages\?after=(\d+)&limit=100$/.exec(route);
      if (req.method === "GET" && after)
        return reply(
          200,
          [...history.values()]
            .filter((m) => m.channel_id === after[1] && Number(m.id) > Number(after[2]))
            .slice(0, 100),
        );
      const contentType = req.headers["content-type"] ?? "";
      const multipart = contentType.startsWith("multipart/");
      const payload = multipart
        ? (await new Response(raw, { headers: { "content-type": contentType } }).formData()).get("payload_json")
        : raw;
      const body = {
        ...(typeof payload === "string" && payload ? JSON.parse(payload) : {}),
        ...(multipart ? { bytes: raw.length } : {}),
      } as Record<string, unknown>;
      if (req.method === "POST" && route === "/users/@me/channels") {
        sent.push({ method: req.method, route, body });
        return reply(200, { id: dm(String(body.recipient_id)), type: 1 });
      }
      // A user's id is not a channel: Discord answers Unknown Channel.
      const channel = /^\/channels\/([^/]+)\//.exec(route)?.[1];
      if (channel && dmOf.has(channel)) return reply(404, { message: "Unknown Channel", code: 10003 });
      const ref = body.message_reference as { message_id?: string; fail_if_not_exists?: boolean } | undefined;
      if (ref?.fail_if_not_exists && history.get(ref.message_id ?? "")?.channel_id !== channel)
        return reply(404, { message: "Unknown Message" });
      sent.push({ method: req.method ?? "", route, body });
      if (route.endsWith("/typing")) return reply(204);
      const id = String(nextId++);
      if (req.method === "POST" && channel && route.endsWith("/messages")) {
        history.set(id, { ...body, id, channel_id: channel, ...{ author: { id: "1", bot: true } } });
      }
      return reply(200, { id });
    });
  });

  const gateway = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  const sockets = new Set<import("ws").WebSocket>();
  gateway.on("connection", (ws) => {
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
    ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30_000 } }));
    ws.on("message", (raw) => {
      const f = JSON.parse(String(raw)) as { op: number; d?: { token?: string; intents?: number } };
      if (f.op === 1) ws.send(JSON.stringify({ op: 11 }));
      if (f.op === 2) {
        if (f.d?.token !== token) return ws.close(4004, "Authentication failed");
        identified.push({ intents: f.d.intents ?? 0 });
        ws.send(JSON.stringify({ op: 0, s: ++seq, t: "READY", d: { user: { id: "1", username: "apx_test_bot" } } }));
      }
    });
  });
  const dispatch = (t: string, d: object) => {
    for (const ws of sockets) ws.send(JSON.stringify({ op: 0, s: ++seq, t, d }));
  };

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => (gateway.address() ? r() : gateway.once("listening", () => r())));
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v10`;
  const gatewayUrl = `ws://127.0.0.1:${(gateway.address() as AddressInfo).port}`;

  /** A user's direct-message channel with the bot (one per user). */
  const dm = (userId: string) => {
    const known = dmOf.get(userId);
    if (known) return known;
    const id = String(nextDm++);
    dmOf.set(userId, id);
    return id;
  };
  const author = (from: { id: string; name: string }) => ({ id: from.id, username: from.name.toLowerCase() });

  return {
    urls: { api, gateway: gatewayUrl, cdn: api },
    sent,
    failures,
    beforeReply,
    identified,
    guild,
    history,
    dm,
    /**
     * A direct message to the bot (or, with `guild`, a message in a server's channel: `room`, else "777"); `mention`
     * @mentions the bot, `replyToBot` answers one of its messages. Returns the message's id.
     */
    message(
      from: { id: string; name: string },
      content: string,
      opts: {
        guild?: boolean;
        bot?: boolean;
        room?: string;
        mention?: boolean;
        /** A role the content names as <@&id>; "7001" is the bot's own. */
        role?: string;
        replyToBot?: boolean;
        replyTo?: string;
        /** Other people the content names as <@id>. */
        mentions?: Array<{ id: string; name: string }>;
      } = {},
    ): string {
      const id = String(nextId++);
      const inServer = opts.guild || Boolean(opts.room);
      const record = {
        id,
        channel_id: inServer ? (opts.room ?? "777") : dm(from.id),
        ...(inServer ? { guild_id: guild.id } : {}),
        author: { ...author(from), ...(opts.bot ? { bot: true } : {}) },
        content: opts.role ? `<@&${opts.role}> ${content}` : opts.mention ? `<@1> ${content}` : content,
        ...(opts.role ? { mention_roles: [opts.role] } : {}),
        mentions: [
          ...(opts.mention ? [{ id: "1", username: "apx_test_bot" }] : []),
          ...(opts.mentions ?? []).map(author),
        ],
        ...(opts.replyToBot ? { referenced_message: { author: { id: "1", username: "apx_test_bot" } } } : {}),
        ...(opts.replyTo ? { message_reference: { message_id: opts.replyTo } } : {}),
      };
      history.set(id, record);
      dispatch("MESSAGE_CREATE", record);
      return id;
    },
    press(from: { id: string; name: string }, customId: string) {
      dispatch("INTERACTION_CREATE", {
        id: String(nextId++),
        token: "itoken",
        type: 3,
        channel_id: dm(from.id),
        user: author(from),
        data: { custom_id: customId },
      });
    },
    /** Any Gateway event as given, also one shaped in a way Discord should not send. */
    raw(t: string, d: unknown) {
      for (const ws of sockets) ws.send(JSON.stringify({ op: 0, s: ++seq, t, d }));
    },
    /** Drops every Gateway connection, as Discord does now and then. */
    drop() {
      for (const ws of sockets) ws.close(4000, "reconnect");
    },
    connections: () => sockets.size,
    messagesTo(channel: string) {
      return sent.filter((s) => s.method === "POST" && s.route === `/channels/${channel}/messages`);
    },
    close: async () => {
      for (const ws of sockets) ws.terminate();
      await new Promise<void>((r) => gateway.close(() => r()));
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
