// What an agent gets of an answer that is theirs: all of it, and nothing of anyone else's (DECISIONS.md#d-331).
import assert from "node:assert/strict";
import { test } from "node:test";
import { provesTheirs } from "./attention-proof.ts";
import { onlyTheirs } from "./attention-theirs.ts";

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

test("what is inside their own record stays, and only a part that is someone else's goes", () => {
  const mine = "+5491100000123";
  const left = (customer: object, from: "phone" | "code" = "phone") => {
    const proof = { path: ["customer", from === "phone" ? "phone" : "id"], from };
    const answer = { customer: { id: "C-1", phone: mine, ...customer } };
    assert.ok(provesTheirs(answer, proof, from === "phone" ? mine : "C-1"));
    const kept = onlyTheirs(answer, proof, from === "phone" ? mine : "C-1") as typeof answer;
    const { id: _id, phone: _phone, ...rest } = kept.customer as Record<string, unknown>;
    return rest;
  };
  const own = {
    name: "Ana",
    email: "ana@example.com",
    orders: [{ id: 1042, order_number: 7, status: "sent", items: [{ sku: "A" }] }],
    addresses: [{ street: "Main 1", receives: "Ana" }],
    invoices: { "1042": { total: 3 }, "7791234567890": { total: 4 } },
    last_order: { items: ["Mate"], tracking: "00012345678901" },
  };
  assert.deepEqual(left(own), own);
  assert.deepEqual(left(own, "code"), own);
  assert.deepEqual(
    left({
      orders: [
        { id: 1, courier: { phone: "+5491100000999", name: "Bob" } },
        { id: 2, phone: "+5491100000124" },
      ],
      contacts: [{ name: "Bob", email: "bob@example.com" }],
    }),
    { orders: [{ id: 1 }], contacts: [] },
  );
});

test("someone else in a row, among other words, or around the order is noticed too", () => {
  const mine = "+5491100000123";
  const proof = { path: ["order", "placed_by", "phone"], from: "phone" as const };
  const order = { placed_by: { phone: mine }, total: 3 };
  const left = (more: object) => {
    const { order: _order, ...rest } = onlyTheirs({ order, ...more }, proof, mine) as Record<string, unknown>;
    return rest;
  };
  assert.deepEqual(
    left({
      rows: [
        ["+5491100000124", "Bob", "Main 1"],
        [mine, "Ana"],
        ["A", 3],
      ],
    }),
    {
      rows: [
        [mine, "Ana"],
        ["A", 3],
      ],
    },
  );
  assert.deepEqual(left({ seen: [{ phone: mine }, "bob@example.com"] }), { seen: [{ phone: mine }] });
  assert.deepEqual(left({ notes: [{ from: "Bob <bob@example.com>", text: "PRIVATE" }, { text: "Open" }] }), {
    notes: [{ text: "Open" }],
  });
  assert.deepEqual(left({ last_customer_email: "bob@example.com", page: 1 }), { page: 1 });

  // The field that proves it says whose wherever it is.
  const byCode = { path: ["order", "placed_by"], from: "code" as const };
  const answer = { order: { placed_by: "C-1" }, previous: { order: { placed_by: "C-2", address: "PRIVATE" } } };
  assert.deepEqual(onlyTheirs(answer, byCode, "C-1"), { order: { placed_by: "C-1" } });
});

test("a harmless field, or another way of writing them, never takes their order away", () => {
  const mine = "+5491122223333";
  const proof = { path: ["customer", "phone"], from: "phone" as const };
  const kept = (order: object, more: object = {}) => {
    const answer = { customer: { id: 77, phone: mine, email: "ana@example.com", orders: [order], ...more } };
    return (onlyTheirs(answer, proof, mine) as typeof answer).customer.orders[0];
  };
  for (const same of [
    { id: 1, mobile_checkin: true, confirmation_email_sent: true, email_status: "delivered" },
    { id: 1, contact_phone: "11 2222-3333", note: "Sent to ana@example.com." },
    { id: 1, customer_id: 77, uuid: "a-1", reference: "R1" },
    { id: 1, customer_email: "Ana@example.com" },
  ])
    assert.deepEqual(kept(same), same);
  assert.deepEqual(kept({ id: 1, courier_phone: "+5491100000999", state: "on its way" }), {
    id: 1,
    state: "on its way",
  });
  assert.deepEqual(kept({ id: 1, place: "Clinic, tel +54 11 4444 5555, floor 2" }), {
    id: 1,
    place: "Clinic, tel (left out), floor 2",
  });
  // The person's own number, learned from their record, links what is beside it.
  const answer = {
    customer: { id: 77, phone: mine },
    orders: [
      { id: 1, customer_id: 77 },
      { id: 2, customer_id: 78 },
    ],
  };
  assert.deepEqual(onlyTheirs(answer, proof, mine), { ...answer, orders: [{ id: 1, customer_id: 77 }] });
  for (const path of ["uuid", "reference"]) {
    const by = { customer: { [path]: "C-1", orders: [{ [path]: "O-9", state: "sent" }] } };
    assert.deepEqual(onlyTheirs(by, { path: ["customer", path], from: "code" }, "C-1"), by);
  }
  const boxes = { order: { phone: mine, items: { "7791234567890": { units: 1 } } } };
  assert.deepEqual(onlyTheirs(boxes, { path: ["order", "phone"], from: "phone" }, mine), boxes);
});

test("other people inside their own record are not handed over, whether or not its mail is known", () => {
  const mine = "+5491122223333";
  const proof = { path: ["customer", "phone"], from: "phone" as const };
  const bob = { name: "Bob", email: "bob@example.com", address: "PRIVATE" };
  for (const own of [{}, { email: "ana@example.com" }]) {
    const answer = {
      customer: { phone: mine, ...own, bookings: [{ class: "Yoga", attendees: [bob] }], referrals: [bob] },
    };
    assert.deepEqual(onlyTheirs(answer, proof, mine), {
      customer: { phone: mine, ...own, bookings: [{ class: "Yoga", attendees: [] }], referrals: [] },
    });
  }
});
