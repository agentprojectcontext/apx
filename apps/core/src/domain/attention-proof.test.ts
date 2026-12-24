// Whose an answer is, told from the answer itself (DECISIONS.md#d-331).
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFields, onlyTheirs, provesTheirs } from "./attention-proof.ts";

const phone = (value: unknown, who: string, country?: string) =>
  provesTheirs({ customer: { phone: value } }, { path: ["customer", "phone"], from: "phone", country }, who);

test("a phone is the same however it is written, and never by its last digits alone", () => {
  const ana = "+5491100000123";
  for (const same of ["+54 9 11 0000-0123", "+54 11 0000 0123", "0054 (11) 00000123"])
    assert.ok(phone(same, ana), same);
  assert.ok(phone("5491100000123", ana, "54"));
  assert.ok(phone(1100000123, ana, "54"));
  assert.ok(phone("011 0000-0123", ana, "54"));
  // Those digits are somebody's in every country: without knowing which, they prove nothing.
  assert.ok(!phone("1100000123", ana));
  assert.ok(!phone("5491100000123", ana));
  assert.ok(!phone("0111 00000123", "+11100000123"));
  assert.ok(!phone("0491 00000123", "+49100000123", "49"));
  assert.ok(!phone("1100000123", "+11100000123", "54"));
  assert.ok(phone("110 000 0123", "+11100000123", "1"));
  for (const no of ["+5491100000124", "000-0123", "", null, undefined, {}, "ask for Ana +5491100000123", true])
    assert.ok(!phone(no, ana, "54"), String(no));
});

test("an address is the same in any case; a code only as it is", () => {
  const by = (from: "email" | "code", v: unknown, who: string) => provesTheirs({ a: v }, { path: ["a"], from }, who);
  assert.ok(by("email", " Ana@Example.com ", "ana@example.com"));
  assert.ok(!by("email", "ana@example.com, leo@example.com", "ana@example.com"));
  assert.ok(by("code", 77, "77"));
  assert.ok(!by("code", "077", "77"));
  assert.ok(!by("code", "", ""));
});

test("every record has to say it: one that is someone else's, or says nothing, holds back the whole answer", () => {
  const proof = { path: ["orders", "client"], from: "code" as const };
  const answer = (...clients: unknown[]) => ({ orders: clients.map((client) => ({ client })) });
  assert.ok(provesTheirs(answer("7", 7), proof, "7"));
  assert.ok(!provesTheirs(answer("7", "8"), proof, "7"));
  assert.ok(!provesTheirs({ orders: [{ client: "7" }, { total: 3 }] }, proof, "7"));
  assert.ok(!provesTheirs(answer(), proof, "7"));
  for (const odd of [undefined, null, "client 7", 7, [], { orders: "7" }, { client: "7" }])
    assert.ok(!provesTheirs(odd, proof, "7"));
  assert.ok(!provesTheirs({}, { path: ["constructor", "name"], from: "code" }, "Object"));
});

test("what an answer carries of another person is not handed over with theirs", () => {
  const proof = { path: ["order", "phone"], from: "phone" as const };
  const mine = "+5491100000123";
  const answer = {
    order: { phone: mine, state: "on its way", courier_phone: "+5491100000999", lines: [{ sku: "A" }] },
    others: [
      { phone: "+5491100000124", address: "PRIVATE" },
      { phone: mine, state: "ready" },
    ],
    next: { deep: { customer: { phone: "1", address: "PRIVATE" } }, open: true },
  };
  assert.ok(provesTheirs(answer, proof, mine));
  assert.deepEqual(onlyTheirs(answer, proof, mine), {
    order: { phone: mine, state: "on its way", lines: [{ sku: "A" }] },
    others: [{ phone: mine, state: "ready" }],
  });
});

test("another person's record goes whole, however it names them, and what is theirs stays", () => {
  const byPhone = { path: ["order", "customer", "phone"], from: "phone" as const };
  const mine = "+5491100000123";
  const order = { id: 1042, items: [{ id: 7, name: "Mate" }], customer: { name: "Ana", id: 5, phone: mine } };
  const left = (more: object, proof: Parameters<typeof onlyTheirs>[1] = byPhone, who = mine) => {
    const answer = { order, ...more };
    assert.ok(provesTheirs(answer, proof, who));
    const { order: kept, ...rest } = onlyTheirs(answer, proof, who) as Record<string, unknown>;
    assert.deepEqual(kept, order, "their own order comes whole");
    return rest;
  };
  const theirs = { id: 3, customer: { name: "Ana", phone: mine } };
  const bobs = { id: 2, address: "PRIVATE", items: [1], customer: { phone: "+5491100000124" } };
  assert.deepEqual(left({ recent: [bobs, theirs] }), { recent: [theirs] });
  assert.deepEqual(left({ related: [{ email: "bob@example.com", address: "PRIVATE" }] }), { related: [] });
  assert.deepEqual(left({ courier: { name: "Bob", phone: { number: "+5491100000999" } } }), {});
  assert.deepEqual(left({ store: { name: "Acme", open: true } }), { store: { name: "Acme", open: true } });

  // An "id" says a person only inside the customer; everywhere else it is the thing's own.
  const byCode = { path: ["order", "customer", "id"], from: "code" as const };
  assert.deepEqual(left({ recent: [{ customer_id: "78", address: "PRIVATE" }], page: { id: 1 } }, byCode, "5"), {
    recent: [],
    page: { id: 1 },
  });
});

test("someone else is noticed however deep they are, beside what is theirs, and by the name of a field", () => {
  const proof = { path: ["order", "customer_phone"], from: "phone" as const };
  const mine = "+5491100000123";
  const left = (more: object, inside: object = {}) => {
    const answer = { order: { id: 1042, customer_phone: mine, ...inside }, ...more };
    assert.ok(provesTheirs(answer, proof, mine));
    const { order, ...rest } = onlyTheirs(answer, proof, mine) as { order: Record<string, unknown> };
    const { id: _id, customer_phone: _phone, ...own } = order;
    return { ...own, ...rest };
  };
  const bob = { customer: { profile: { name: "Bob", street: "PRIVATE" } } };
  assert.deepEqual(left({ previous: { id: 6, ...bob } }), {});
  assert.deepEqual(left({}, { previous_order: { customer: { data: { first_name: "Bob" } } } }), {});
  // One of a list never vouches for the next one, nor for what the list is part of.
  const members = [{ phone: mine }, { name: "Bob", email: "bob@example.com" }];
  assert.deepEqual(left({ members }), { members: [{ phone: mine }] });
  assert.deepEqual(left({ thread: { subject: "PRIVATE", members } }), {});
  assert.deepEqual(left({ balances: { "+5491100000124": 3000 } }), {});
  assert.deepEqual(left({ balances: { "bob@example.com": 3000 }, open: true }), { open: true });
  assert.deepEqual(left({ balances: { [mine]: 10 }, days: { "2026-12-01": "open" } }), {
    balances: { [mine]: 10 },
    days: { "2026-12-01": "open" },
  });
});

test("the owner is shown what an answer holds, what looks like a person first", () => {
  const fields = answerFields({
    order: { id: 1042, lines: [{ sku: "A" }, { sku: "B" }], customer: { id: "77", email: "a@x.co", mobile: "+1" } },
  });
  assert.deepEqual(
    fields.map((f) => [f.path.join("."), f.whose]),
    [
      ["order.customer.id", "code"],
      ["order.customer.email", "email"],
      ["order.customer.mobile", "phone"],
      ["order.id", undefined],
      ["order.lines.sku", undefined],
    ],
  );
  assert.deepEqual(answerFields("Open 9 to 18"), []);
});
