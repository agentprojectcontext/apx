// Instagram Login webhooks. One comments room per account, never one thread per commenter. No Graph write token.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Inbound } from "../domain/channels.ts";
import { type AdapterIO, type ChannelAdapter, ChannelRefused, SendError } from "./types.ts";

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
      yield {
        external_id: `${field}:${comment}`,
        ref: comment,
        conversation: field,
        sender: { id: author, name: handle ? `@${handle}` : author, ...(handle ? { handle } : {}) },
        text: `[${media.media_product_type === "REELS" ? "Reel" : field === "comments" ? "Post" : "Live"} ${post} · #${comment}${parent ? ` ↳ #${parent}` : ""}]\n${text}`,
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

export function instagramAdapter(raw: string | undefined): ChannelAdapter {
  const [account, secret, verify, extra] = (raw ?? "").trim().split(/\s+/);
  let io: AdapterIO | undefined;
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
    async send() {
      throw new SendError("fatal", "Instagram is for local drafts only");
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
