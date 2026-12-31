import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export const IG = {
  account: "17811111111111111",
  secret: "ab".repeat(16),
  verify: "verify-test-webhook",
  access: `IGAA${"x".repeat(40)}`,
};
export const IG_KEYS = [IG.account, IG.secret, IG.verify];

/** Instagram's API as far as APX uses it: what a post says, and replies to comments. */
export async function fakeInstagram() {
  const published: Array<{ comment: string; message: string }> = [];
  const state = { error: undefined as { status: number; code: number; message: string } | undefined };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => {
      raw += d;
    });
    req.on("end", () => {
      const [, first = "", second] = (req.url ?? "").split("?")[0]?.split("/") ?? [];
      const reply = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== `Bearer ${IG.access}`) return reply(400, { error: { code: 190 } });
      if (req.method === "GET")
        return reply(200, { caption: `About post ${first}`, permalink: `https://www.instagram.com/reel/P${first}/` });
      if (state.error) return reply(state.error.status, { error: state.error });
      assert.equal(second, "replies");
      published.push({ comment: first, message: new URLSearchParams(raw).get("message") ?? "" });
      reply(200, { id: `9${published.length}` });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    published,
    state,
    close: () => server.close(),
  };
}

/** One of its signed webhook deliveries (`sign` false: signed over something else); the status it got. */
export async function deliverInstagram(url: string, entry: object, sign = true): Promise<number> {
  const body = JSON.stringify({ object: "instagram", entry: [{ id: IG.account, ...entry }] });
  const signature = `sha256=${createHmac("sha256", IG.secret)
    .update(sign ? body : `${body} `)
    .digest("hex")}`;
  return (await fetch(url, { method: "POST", body, headers: { "x-hub-signature-256": signature } })).status;
}

/** A comment as the webhook brings it; `from` is its author's id, `post` the reel it is on. */
export const igComment = (
  id: string,
  from = "222",
  post = `9${id}`,
  field = "comments",
  words: { username?: string; text?: string; parent?: string } = {},
) => ({
  field,
  value: {
    from: { id: from, username: words.username ?? `visitor${from}` },
    media: { id: post, media_product_type: "REELS" },
    id,
    ...(words.parent ? { parent_id: words.parent } : {}),
    text: words.text ?? `hello ${id}`,
  },
});
