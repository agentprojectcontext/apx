// Instagram Login: signed webhooks in, and, with the owner's access token, replies to comments out. Each commenter has
// their own chat (comments.ts); live comments and private messages only leave a notice.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Inbound, Presentation } from "../domain/channels.ts";
import type { PostAbout } from "../domain/threads.ts";
import { canPublish } from "./instagram-secret.ts";
import { type AdapterIO, type ChannelAdapter, ChannelRefused, SendError } from "./types.ts";

const GRAPH = "https://graph.instagram.com/v25.0";
const READ_MS = 5_000;
const SEND_MS = 20_000;
/** What Instagram takes in one comment. */
const REPLY_CHARS = 2200;
const CAPTION_CHARS = 1500;
/** Posts remembered while the channel runs, so a busy one is read once. */
const POSTS_MAX = 200;
/** Graph's codes for "too many calls": nothing went out. */
const BUSY = new Set([4, 17, 32, 613]);

type Row = Record<string, unknown>;
const row = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown) => (Array.isArray(v) ? v.map(row) : []);
const id = (v: unknown) => (typeof v === "string" && /^\d{1,32}$/.test(v) ? v : "");
const clean = (v: unknown, n: number) =>
  typeof v === "string"
    ? v
        .replace(/[\p{Cc}\p{Cf}]/gu, " ")
        .trim()
        .slice(0, n)
    : "";
const equal = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function* events(body: Row, account: string): Generator<Inbound> {
  if (body.object !== "instagram") return;
  for (const entry of rows(body.entry)) {
    if (entry.id !== account) continue;
    for (const change of rows(entry.changes)) {
      const field = change.field;
      if (field !== "comments" && field !== "live_comments") continue;
      const value = row(change.value),
        from = row(value.from),
        media = row(value.media);
      const author = id(from.id),
        comment = id(value.id),
        post = id(media.id);
      const text = clean(value.text, 4096),
        handle = clean(from.username, 64);
      if (!author || author === account || !comment || !text || (!post && field === "comments")) continue;
      const parent = id(value.parent_id);
      const sender = { id: author, name: handle ? `@${handle}` : author, ...(handle ? { handle } : {}) };
      const reel = media.media_product_type === "REELS";
      if (field === "comments") {
        yield {
          external_id: `${field}:${comment}`,
          ref: comment,
          conversation: author,
          sender,
          text,
          private: false,
          comment: { id: post, kind: reel ? "Reel" : "Post", ...(parent ? { parent } : {}) },
        };
        continue;
      }
      yield {
        external_id: `${field}:${comment}`,
        ref: comment,
        conversation: field,
        sender,
        text: `[${reel ? "Reel" : "Live"} ${post} · #${comment}${parent ? ` ↳ #${parent}` : ""}]\n${text}`,
        private: false,
        room: { called: false },
      };
    }
    // Keep only a notice, not a private message body, attachment, link or button payload in a shared feed.
    for (const item of rows(entry.messaging)) {
      const author = id(row(item.sender).id),
        message = row(item.message);
      const mid = message.mid ?? row(item.postback).mid;
      if (
        !author ||
        author === account ||
        row(item.recipient).id !== account ||
        message.is_echo ||
        typeof mid !== "string" ||
        !/^[\w+/=.:~-]{1,512}$/.test(mid)
      )
        continue;
      yield {
        external_id: `messages:${mid}`,
        conversation: "messages",
        sender: { id: author, name: author },
        text: "Instagram · ✉",
        private: false,
        room: { called: false },
      };
    }
  }
}

export function instagramAdapter(raw: string | undefined, graph = GRAPH): ChannelAdapter {
  const [account, secret, verify, access, extra] = (raw ?? "").trim().split(/\s+/);
  const token = canPublish(raw) ? access : undefined;
  const known = new Map<string, PostAbout>();
  let io: AdapterIO | undefined;

  async function publish(p: Presentation, files: number): Promise<string | undefined> {
    const comment = id(p.reply_to);
    const message = p.text.trim();
    if (!comment) throw new SendError("fatal", "on Instagram only a comment can be answered");
    if (!token)
      throw new SendError("fatal", "Instagram needs its access token to publish: add it in this account's settings");
    if (files) throw new SendError("fatal", "a reply to a comment on Instagram takes only text");
    if (!message || message.length > REPLY_CHARS)
      throw new SendError("fatal", `a reply on Instagram has between 1 and ${REPLY_CHARS} characters`);
    // A failure on the way may come after it was published: never tried again by itself.
    const r = await fetch(`${graph}/${comment}/replies`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: new URLSearchParams({ message }),
      signal: AbortSignal.timeout(SEND_MS),
    });
    const body = row(await r.json().catch(() => ({})));
    if (r.ok) return id(body.id) || undefined;
    const error = row(body.error);
    if (r.status === 429 || BUSY.has(Number(error.code))) throw new SendError("retry", "Instagram asked to wait");
    if (error.code === 190)
      throw new SendError("fatal", "Instagram's access token expired: add a new one in this account's settings");
    if (r.status >= 500) throw new SendError("uncertain", `Instagram answered ${r.status}`);
    throw new SendError("fatal", clean(error.message, 200) || `Instagram answered ${r.status}`);
  }

  return {
    caps: { typing: false, buttons: false },
    async start(next) {
      if (
        !account ||
        !id(account) ||
        !secret ||
        !/^[a-f0-9]{32}$/i.test(secret) ||
        !verify ||
        !/^[\w.-]{16,128}$/.test(verify) ||
        equal(verify, secret) ||
        (access && !token) ||
        extra
      )
        throw new ChannelRefused(
          "Instagram needs the numeric account ID, app secret and a separate verification token",
        );
      io = next;
      return { account };
    },
    async stop() {
      io = undefined;
    },
    async send(_conversation, p, files) {
      const external_id = await publish(p, files?.length ?? 0);
      return external_id ? { external_id } : {};
    },
    async post(post) {
      if (!token || !id(post)) return undefined;
      const had = known.get(post);
      if (had) return had;
      try {
        const r = await fetch(`${graph}/${post}?fields=caption,permalink`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(READ_MS),
        });
        if (!r.ok) return undefined;
        const body = row(await r.json());
        const link = clean(body.permalink, 300);
        const about: PostAbout = {
          caption: clean(body.caption, CAPTION_CHARS),
          ...(/^https:\/\/(?:www\.)?instagram\.com\//.test(link) ? { link } : {}),
        };
        if (known.size >= POSTS_MAX) known.clear();
        known.set(post, about);
        return about;
      } catch {
        return undefined;
      }
    },
    async webhook(req, signal) {
      if (!io || !account || !secret || !verify || signal?.aborted) return { status: 503 };
      if (req.method === "GET") {
        const q = new URLSearchParams(req.query);
        const single = (name: string) => (q.getAll(name).length === 1 ? q.get(name) : null);
        const challenge = single("hub.challenge");
        if (
          single("hub.mode") !== "subscribe" ||
          !equal(single("hub.verify_token") ?? "", verify) ||
          !challenge ||
          !/^[\w.-]{1,512}$/.test(challenge)
        )
          return { status: 403 };
        return { status: 200, body: challenge };
      }
      if (req.method !== "POST") return { status: 405 };
      const expected = `sha256=${createHmac("sha256", secret).update(req.body).digest("hex")}`;
      if (!equal(req.headers["x-hub-signature-256"] ?? "", expected)) return { status: 401 };
      let payload: Row;
      try {
        payload = row(JSON.parse(req.body.toString("utf8")));
      } catch {
        return { status: 400 };
      }
      for (const message of events(payload, account)) io.receive(message);
      return { status: 200, body: "EVENT_RECEIVED" };
    },
  };
}
