// The same person written another way is still blocked, and nobody else is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { learnedKeys, type Sender, senderKeys, typedBlock } from "./block-keys.ts";

/** Whether what the owner typed blocks this sender. */
function blocks(type: string, typed: string, who: Sender, country?: "AR" | "US"): boolean {
  const t = typedBlock(type, typed, country);
  assert.ok("keys" in t, `${typed}: ${"problem" in t ? t.problem : ""}`);
  return senderKeys(type, who).some((k) => t.keys.includes(k));
}
const refused = (type: string, typed: string) => "problem" in typedBlock(type, typed);

test("a phone number matches with or without its prefix, its spaces and the mobile digit some countries add", () => {
  const ar = { id: "5491155550001@s.whatsapp.net" };
  for (const typed of ["+54 9 11 5555-0001", "+54 11 5555-0001", "5491155550001", "5491155550001@s.whatsapp.net"])
    assert.ok(blocks("whatsapp", typed, ar), typed);
  assert.ok(blocks("whatsapp", "11 5555-0001", ar, "AR"), "no country code: the owner's country");
  assert.ok(blocks("whatsapp", "+54 9 11 5555-0001", { id: "5491155550001:12@s.whatsapp.net" }), "another device");
  assert.ok(blocks("whatsapp", "+52 55 1234 5678", { id: "5215512345678@s.whatsapp.net" }), "Mexico's old 1");
  assert.ok(blocks("sms", "+55 11 98765-4321", { id: "+551187654321" }), "Brazil's ninth digit");
  assert.ok(blocks("sms", "+1 (212) 555-6601", { id: "+12125556601" }));
  assert.ok(!blocks("whatsapp", "+54 9 11 5555-0001", { id: "5491155550002@s.whatsapp.net" }), "one digit off");
  assert.ok(refused("whatsapp", "12"));
  assert.ok(refused("whatsapp", "120363000000000001@g.us"), "a group is nobody");
});

test("a WhatsApp private id is the number it comes with", () => {
  const hidden = { id: "200000000000001@lid", also: ["5491155550001@s.whatsapp.net"] };
  assert.ok(blocks("whatsapp", "+5491155550001", hidden));
  assert.ok(blocks("whatsapp", "200000000000001@lid", hidden));
  assert.ok(!blocks("whatsapp", "+5491155550001", { id: "200000000000001@lid" }), "alone it names no number");
});

test("mail matches whatever its case, tag and Gmail's dots; a domain takes the ones under it and no lookalike", () => {
  assert.ok(blocks("email", "Mallory@Example.com", { id: "mallory+news@example.com" }));
  assert.ok(blocks("email", "mal.lory@gmail.com", { id: "mallory@googlemail.com" }));
  assert.ok(!blocks("email", "mal.lory@example.com", { id: "mallory@example.com" }), "dots count elsewhere");
  assert.ok(blocks("email", "@acme.example", { id: "x@news.acme.example" }));
  assert.ok(!blocks("email", "@acme.example", { id: "x@notacme.example" }));
  assert.ok(!blocks("email", "ana@acme.example", { id: "x@acme.example" }), "one address is not its domain");
  assert.ok(refused("email", "mallory"));
});

test("mail with a name, a final dot or accents is the same address, and a country's shared ending is no domain", () => {
  const mallory = { id: "mallory@acme.example" };
  for (const typed of ["Mallory <mallory@acme.example>", "mallory@acme.example.", "@acme.example.", "@Acme.Example"])
    assert.ok(blocks("email", typed, mallory), typed);
  for (const id of ["mallory@acme.example.", "Mallory <mallory@acme.example>", "x@news.acme.example."])
    assert.ok(blocks("email", "@acme.example", { id }), id);
  assert.ok(blocks("email", "@münchen.example", { id: "x@xn--mnchen-3ya.example" }));
  assert.ok(blocks("imessage", "mallory@acme.example", { id: "Mallory@acme.example." }));
  for (const typed of ["@co.uk", "@Com.AR", "@co.uk.", "@example."]) assert.ok(refused("email", typed), typed);
  assert.ok(blocks("email", "@acme.co.uk", { id: "x@acme.co.uk" }));
  assert.ok(!blocks("email", "@acme.co.uk", { id: "x@northwind.co.uk" }));
});

test("a username matches in any case and as a link, an id only as itself", () => {
  for (const typed of ["@Mallory_X", "mallory_x", "https://t.me/mallory_x"])
    assert.ok(blocks("telegram", typed, { id: "6601", handle: "Mallory_X" }), typed);
  assert.ok(blocks("telegram", "6601", { id: "6601", handle: "someone_new" }), "renamed: still their id");
  assert.ok(!blocks("telegram", "@mallory_x", { id: "6602", handle: "mallory_xy" }));
  assert.ok(!blocks("telegram", "6601", { id: "9", handle: "6601" }), "an id is not somebody's username");
  assert.ok(blocks("discord", "mallory.x", { id: "660000000000000001", handle: "Mallory.X" }));
});

test("a Twitch username made of digits blocks that user, not whoever has that number as their id", () => {
  assert.ok(blocks("twitch", "12345", { id: "900", handle: "12345" }));
  assert.ok(!blocks("twitch", "12345", { id: "12345", handle: "ana" }));
});

test("on IRC a block takes the account behind a nick, so another nick does not get through, and never the nick", () => {
  assert.ok(blocks("irc", "Mallory", { id: "account:mal", handle: "mallory" }));
  const learned = learnedKeys("irc", { id: "account:Mal", handle: "mallory" });
  assert.ok(senderKeys("irc", { id: "account:mal", handle: "somebody_else" }).some((k) => learned.includes(k)));
  assert.ok(!senderKeys("irc", { id: "nick:somebody_else", handle: "somebody_else" }).some((k) => learned.includes(k)));
  assert.deepEqual(learnedKeys("irc", { id: "nick:mallory", handle: "mallory" }), []);
});

test("Slack, where a name is not one person, asks for the member id; ntfy has nobody to block", () => {
  assert.ok(blocks("slack", "u0mallory1", { id: "U0MALLORY1" }));
  assert.ok(refused("slack", "@mallory"));
  assert.ok(refused("ntfy", "mallory"));
});
