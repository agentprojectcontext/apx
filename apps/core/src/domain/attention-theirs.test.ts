// What an agent gets of an answer that is theirs: all of it, and nothing of anyone else's (DECISIONS.md#d-336).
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

test("a number of someone else's gives them away however it is written, and says nothing of an order", () => {
  const mine = "+5491122223333";
  const proof = { path: ["customer", "phone"], from: "phone" as const };
  const left = (customer: object, more: object = {}) => {
    const answer = { customer: { id: 77, account_id: 1, phone: mine, ...customer }, ...more };
    const { customer: c, ...rest } = onlyTheirs(answer, proof, mine) as typeof answer;
    const { id: _id, account_id: _account, phone: _phone, ...own } = c;
    return { ...own, ...rest };
  };
  const theirs = { id: 1, customer_id: 77, account_id: 1 };
  // The account they share says less than the customer that is another one.
  assert.deepEqual(left({}, { orders: [theirs, { id: 2, customer_id: 78, account_id: 1, ship_to: "Bob, PRIVATE" }] }), {
    orders: [theirs],
  });
  assert.deepEqual(left({ bookings: [{ id: 3, attendees: [{ customer_id: 78, name: "Bob", address: "PRIVATE" }] }] }), {
    bookings: [{ id: 3, attendees: [] }],
  });
  assert.deepEqual(left({ companions: [{ name: "Bob", dni: "30111222" }] }), { companions: [] });
  for (const more of [{ phone: "+5491155550000 (WhatsApp)" }, { whatsapp: "5491155550000@s.whatsapp.net" }])
    assert.deepEqual(left({}, { recent: [{ ...more, name: "Bob", address: "PRIVATE" }] }), { recent: [] });
});

test("what they share with others, or an empty value, is not theirs alone; their phone is, however it is written", () => {
  const mine = "+5491122223333";
  const proof = { path: ["customer", "phone"], from: "phone" as const };
  const bob = { name: "Bob", address: "PRIVATE" };
  const shared = {
    customer: { id: 77, account_id: 1, user_id: 3, phone: mine },
    orders: [{ id: 2, account_id: 1, user_id: 3, client_id: 78, ship_to: "PRIVATE" }],
  };
  assert.deepEqual(onlyTheirs(shared, proof, mine), { ...shared, orders: [] });
  const empty = { phone: mine, mobile: "0000000000", passport: "N/A" };
  const others = [
    { ...bob, phone: "11 5555-0000" },
    { ...bob, passport: "pending 1" },
  ];
  assert.deepEqual(onlyTheirs({ customer: { ...empty, referrals: others } }, proof, mine), {
    customer: { ...empty, referrals: [] },
  });
  const note = (text: string) => ({ customer: { phone: mine, orders: [{ id: 1, note: text }] } });
  assert.deepEqual(onlyTheirs(note("Bob/bob@example.com"), proof, mine), note("Bob/(left out)"));
  assert.deepEqual(onlyTheirs(note("npm/pkg@1.2.3"), proof, mine), note("npm/pkg@1.2.3"));
  for (const contact_phone of [mine, "011 15 2222-3333", "+54 11 2222-3333"]) {
    const orders = [{ id: 1, contact_phone }];
    const byId = { customer: { id: "77", phone: "+54 11 2222-3333", orders } };
    assert.deepEqual(onlyTheirs(byId, { path: ["customer", "id"], from: "code" }, "77"), byId, contact_phone);
    assert.deepEqual(onlyTheirs({ customer: { phone: mine, orders } }, proof, mine), {
      customer: { phone: mine, orders },
    });
  }
});

test("a picture's name and how many people it is for are nobody's data", () => {
  const mine = "+5491122223333";
  const answer = {
    order: {
      phone: mine,
      items: [{ sku: "A", image: "https://cdn.example.com/mate@2x.png", icon: "mate@2x.png" }],
      rooms: [{ type: "double", guests: 2 }],
    },
  };
  assert.deepEqual(onlyTheirs(answer, { path: ["order", "phone"], from: "phone" }, mine), answer);
});

test("megabytes of odd text are read at once", () => {
  const mine = "+5491122223333";
  const named = { customer: { phone: mine }, more: { ["a".repeat(1_000_000)]: 1 } };
  assert.ok(onlyTheirs(named, { path: ["customer", "phone"], from: "phone" }, mine));
  const big = 1_000_000;
  for (const text of [
    "A".repeat(big),
    `a@${".".repeat(big)}`,
    "a@b.".repeat(big / 4),
    "+1".repeat(big / 2),
    "1 ".repeat(big / 2),
  ])
    for (const key of ["photo", "phone_note", "email"]) {
      const answer = { customer: { phone: mine, [key]: text } };
      assert.equal(
        (onlyTheirs(answer, { path: ["customer", "phone"], from: "phone" }, mine) as typeof answer).customer.phone,
        mine,
      );
    }
});

const MINE = "+5491122223333";
const byPhone = { path: ["customer", "phone"], from: "phone" as const };
const me = { id: 77, phone: MINE };
/** Whether anything of the other person's got through, as the agent would read it. */
const leaks = (answer: unknown, proof: Parameters<typeof onlyTheirs>[1] = byPhone, who = MINE) => {
  assert.ok(provesTheirs(answer, proof, who), JSON.stringify(answer));
  return JSON.stringify(onlyTheirs(answer, proof, who)).includes("PRIVATE");
};
const PRIVATE = { address: "PRIVATE" };

test("another person beside them never gets through, however the service names them", () => {
  const named: object[] = [
    { customer_ids: [78] },
    { customers: [78] },
    { members: [78, 79] },
    { users: [77, 78], customer_name: "Bob" },
    { id_clientes: 78 },
    { "1": 10, "77": 5, customer_name: "Bob" },
    { customer_name: "Bob", note: "cc ana@example.com" },
    { customer_name: "Bob", note: MINE },
    { customer_name: "Bob", referred_by_phone: MINE },
    { customer: { id: 78, name: "Bob" }, referred_by: { phone: MINE } },
    { client_id: 78 },
    { customerid: 78 },
  ];
  for (const key of ["phone1", "telefono2", "tel1", "whatsApp", "WhatsApp", "customerphonenumber", "telefone"])
    named.push({ name: "Bob", [key]: "11 5555-0000" });
  const odd = ["11 5555–0000", "11 5555‑0000", "11 5555\u200b0000", "11_5555_0000", "１１５５５５００００", "4521"];
  for (const phone of odd) named.push({ name: "Bob", phone });
  for (const email of ["bob@localhost", '"bob"@example.com', "bob＠example.com"]) named.push({ name: "Bob", email });
  for (const known of [{}, { email: "ana@example.com", name: "Ana" }])
    for (const x of named)
      for (const answer of [
        { customer: { ...me, ...known }, recent: [{ id: 9, ...x, ...PRIVATE }] },
        { customer: { ...me, ...known }, previous: { id: 9, ...x, ...PRIVATE } },
      ])
        assert.ok(!leaks(answer), JSON.stringify(x));
});

test("inside their own record, one that is somebody else's goes, as deep as it says so", () => {
  const named: object[] = [
    { customer: { id: 78, phone: "+5491155550000", name: "Bob" } },
    { detail: { customer: { id: 78 } } },
    { customer: "Bob" },
    { customer_name: "Bob" },
    { customer_phone_1: "+5491155550000" },
    { customerphone: "+5491155550000" },
    { customer_email_address: "bob@example.com" },
    { passport: "AAB123456" },
    { curp: "PEXB850101MDFRRB09" },
    { phone: "+34 1122223333" },
    { phone: "4521" },
  ];
  for (const key of ["client_id", "customerid", "customer_no", "customer_key", "clientId"]) named.push({ [key]: 78 });
  for (const key of ["documento", "document_number", "cuit", "rut", "dni"]) named.push({ [key]: "30111222" });
  for (const known of [{}, { name: "Ana", passport: "XK123456", curp: "GOMA850101HDFLRN09" }])
    for (const x of named) {
      const order = { id: 2, ...x, ship_to: "PRIVATE" };
      assert.ok(!leaks({ customer: { ...me, ...known, orders: [order] } }), JSON.stringify(x));
      const many = { customers: [{ ...me, ...known, orders: [order] }] };
      assert.ok(!leaks(many, { path: ["customers", "phone"], from: "phone" }), `${JSON.stringify(x)} (a list)`);
    }
});

test("what they share with others never vouches for a record", () => {
  for (const shared of [
    { owner_email: "seller@example.com" },
    { account_phone: "+5491100000999" },
    { seller: { email: "seller@example.com" } },
  ])
    for (const x of [{ customer_name: "Bob" }, { name: "Bob" }, { client_id: 78 }]) {
      const answer = { customer: { ...me, ...shared }, recent: [{ ...x, ...shared, ...PRIVATE }] };
      assert.ok(!leaks(answer), JSON.stringify(answer));
    }
});

test("of people kept by their number, only theirs is handed over", () => {
  const byId = { path: ["customer", "id"], from: "code" as const };
  const left = (more: object) => {
    const { customer: _c, ...rest } = onlyTheirs({ customer: { id: "C-1" }, ...more }, byId, "C-1") as Record<
      string,
      unknown
    >;
    return rest;
  };
  const ana = { "C-1": { name: "Ana" } };
  assert.deepEqual(left({ customers: { ...ana, "C-2": { name: "Bob", ...PRIVATE } } }), { customers: ana });
  assert.deepEqual(left({ balances: { "C-1": 10, "C-2": 3000 } }), { balances: { "C-1": 10 } });
  const phones = { customer: me, people: { [MINE]: { city: "Rosario" }, bob: PRIVATE } };
  assert.ok(!leaks(phones));
  // Beyond what a number holds exactly, two of them read as one.
  const big =
    '{"customer":{"id":1234567890123456789},"recent":[{"customer_id":1234567890123456700,"address":"PRIVATE"}]}';
  assert.equal(provesTheirs(JSON.parse(big), byId, "1234567890123456789"), false);
});

test("what is theirs stays, whatever the shape it comes in", () => {
  const phone = (...path: string[]) => ({ path, from: "phone" as const });
  const same = (answer: unknown, proof: Parameters<typeof onlyTheirs>[1]) =>
    assert.deepEqual(onlyTheirs(answer, proof, MINE), answer);
  const order = { id: 1, customer_id: 77, total: 3 };
  same({ customers: [me], orders: [order] }, phone("customers", "phone"));
  same({ id: 77, phone: MINE, email: "ana@example.com", name: "Ana", orders: [order] }, phone("phone"));
  same({ data: { id: 77, phone: MINE, email: "ana@example.com", orders: [order] } }, phone("data", "phone"));
  same(
    { order: { customer_phone: MINE, customer_email: "ana@example.com", total: 3 } },
    phone("order", "customer_phone"),
  );
  same(
    { customer: { ...me, name: "Ana Paz", orders: [{ id: 1, customer_name: "Ana Paz", customer: { id: 77 } }] } },
    byPhone,
  );
  same(
    { customer: { ...me, dni: "30111222", orders: [{ id: 1, dni: "N/A", dni_type: "D", passport_expiry: "2030" }] } },
    byPhone,
  );
  same({ customer: me, items: [{ name: "Mate", user_rating: 4.5 }], rooms: [{ guests: "2" }, { guests: 3 }] }, byPhone);
  same({ customer: me, documents: [{ title: "Terms", url: "https://example.com/terms" }] }, byPhone);
  same({ customer: { ...me, whatsapp: { messages: [{ id: "1234567890", text: "Hi" }] } } }, byPhone);
  same({ customer: { ...me, account: { plan: "Pro", balance: 3 }, contact_email: "ana@example.com" } }, byPhone);
});

test("a long name of a field, or thousands of people, never hold the core", () => {
  // Read again for each value, either of these takes minutes.
  const named = { customer: me, ["foo bar baz ".repeat(1600)]: Array(10_000).fill("x") };
  assert.deepEqual(onlyTheirs(named, byPhone, MINE), { customer: me });
  const many = Array.from({ length: 10_000 }, (_, i) => ({ phone: MINE, mobile: `+54911${20_000_000 + i}` }));
  const others = many.map((_, i) => ({ phone: `11 ${50_000_000 + i}` }));
  assert.ok(!leaks({ customer: many, others }));
});

test("a number they share, or somebody else's kept in their record, is not learned as theirs", () => {
  for (const [shared, x] of [
    [{ tenant_id: 1 }, { tenant_id: 1, customer_name: "Bob" }],
    [{ client_id: 5 }, { client_id: 5, customer_name: "Bob" }],
    [{ tenant_id: 1 }, { customer_id: 1 }],
    [{ referral_email: "bob@example.com" }, { email: "bob@example.com", name: "Bob" }],
    [{ referral_id: 78 }, { customer_id: 78 }],
    [{ guest_phone: "+5491155550000" }, { phone: "+5491155550000" }],
    [{ companion_dni: "30111222" }, { dni: "30111222" }],
  ] as const)
    assert.ok(!leaks({ customer: { ...me, ...shared }, recent: [{ id: 9, ...x, ...PRIVATE }] }), JSON.stringify(x));
  for (const orders of [[{ id: 2, customer: 1, ship_to: "PRIVATE" }], [{ id: 2, customer_number: 1, to: "PRIVATE" }]])
    assert.ok(!leaks({ customer: { ...me, account_id: 1, orders } }), JSON.stringify(orders));
});

test("being somebody's guest, payer or friend does not hand over what is theirs", () => {
  const bob = { id: 78, name: "Bob" };
  for (const x of [
    { patient: bob, payer: { phone: MINE } },
    { customer: { ...bob, phone: "+5491155550000" }, guest: { phone: MINE } },
    { customer_name: "Bob", friend_phone: MINE },
    { patient_name: "Bob", payer_phone: MINE },
    { user_id: 78, contact_phone: MINE },
    { receiver_dni: "30111222" },
  ])
    assert.ok(!leaks({ customer: me, recent: [{ id: 9, ...x, ...PRIVATE }] }), JSON.stringify(x));
});

test("a list of users, contacts or guests is of people, and a row's number is not theirs for being the same", () => {
  const bob = { name: "Bob", ...PRIVATE };
  for (const key of ["users", "contacts", "accounts", "contactos", "cuentas", "guests", "passengers"]) {
    assert.ok(!leaks({ customer: me, [key]: [{ ...bob }] }), key);
    assert.ok(!leaks({ customer: { ...me, [key]: [{ id: 5, ...bob }] } }), key);
    assert.ok(!leaks({ customer: { ...me, [key]: [{ id: 77, ...bob }] } }), key);
    assert.ok(!leaks({ customer: me, [key]: { uB: bob } }), key);
  }
  assert.ok(!leaks({ customer: me, order: { id: 3, contact: { first_name: "Bob", street: "PRIVATE" } } }));
  assert.ok(!leaks({ customer: { ...me, orders: [{ id: 2, customers: [{ id: 78, name: "Bob" }], to: "PRIVATE" }] } }));
  assert.ok(!leaks({ customer: { ...me, name: "Анна Smith", guests: [{ name: "Борис Smith", ...PRIVATE }] } }));
});

test("an ordinary field about the customer never takes their own order away", () => {
  const name = "Ana Maria Perez";
  for (const x of [
    { customer_address_id: 4 },
    { customer_group_id: 1 },
    { client_order_id: "A-9" },
    { customer_tax_id: 3 },
    { contact_phone: "+5491155550000" },
    { customer_type_code: "R" },
    { customer_order_number: 12 },
    { customer_name: "Ana M. Perez" },
    { customer_name: "Sra. Ana Perez" },
    { passenger: { name: "Leo" } },
  ]) {
    const inside = { customer: { ...me, name, orders: [{ id: 1, ...x, total: 3 }] } };
    const beside = { customer: { ...me, name }, orders: [{ id: 1, customer_id: 77, ...x, total: 3 }] };
    for (const answer of [inside, beside])
      assert.ok(JSON.stringify(onlyTheirs(answer, byPhone, MINE)).includes('"total":3'), JSON.stringify(x));
  }
  const anna = { ...me, name: "Анна Петрова", "E-mail": "anna@example.com" };
  const answer = { customer: { ...anna, orders: [{ id: 1, customer_name: "Анна Петрова" }] } };
  assert.deepEqual(onlyTheirs(answer, byPhone, MINE), answer);
});

test("called another way than where they are known, somebody by another name is not them", () => {
  for (const x of [
    { member_id: 77, name: "Bob" },
    { patient_id: 77, name: "Bob" },
    { patient_name: "Bob", client_phone: MINE },
    { spouse_name: "Bob", client_id: 77 },
  ])
    assert.ok(!leaks({ customer: me, recent: [{ id: 9, ...x, ...PRIVATE }] }), JSON.stringify(x));
  assert.ok(!leaks({ customer: me, clients: [{ id: 77, name: "Bob", ...PRIVATE }] }));
  const mine = { ...me, name: "Ana Maria Perez Gomez" };
  assert.ok(!leaks({ customer: { ...mine, orders: [{ id: 1, customer_name: "Maria Perez Lopez", ...PRIVATE }] } }));
});

test("their number as the only thing that says whose an order is keeps it", () => {
  const subscriptions = { data: [{ id: "sub_1", customer: "cus_1", status: "active" }] };
  const answer = { data: [{ id: "cus_1", phone: MINE, subscriptions }] };
  assert.deepEqual(onlyTheirs(answer, { path: ["data", "phone"], from: "phone" }, MINE), answer);
});
