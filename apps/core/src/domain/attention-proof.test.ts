// Whose an answer is, told from the answer itself (DECISIONS.md#d-336).
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFields, onlyReads, provesTheirs } from "./attention-proof.ts";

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

test("the agent reads only the values the owner left marked, and none that came later", () => {
  const answer = {
    order: {
      state: "sent",
      paid: true,
      tags: ["a"],
      customer: { name: "Ana", phone: "+1" },
      lines: [{ sku: "A", cost: 3 }],
    },
    recent: [{ id: 1, address: "PRIVATE" }],
    note: { from: "PRIVATE" },
  };
  const reads = [
    ["order", "state"],
    ["order", "paid"],
    ["order", "tags"],
    ["order", "lines", "sku"],
    ["recent", "id"],
    ["note"],
  ];
  assert.deepEqual(onlyReads(answer, reads), {
    order: { state: "sent", paid: true, tags: ["a"], lines: [{ sku: "A" }] },
    recent: [{ id: 1 }],
  });
  assert.deepEqual(onlyReads(answer, [["gone"]]), {});
  assert.deepEqual(onlyReads([{ a: 1, b: 2 }], [["a"]]), [{ a: 1 }]);
  const cells = {
    rows: [
      ["1", null, "sent"],
      ["2", "gift", "ready"],
    ],
  };
  assert.deepEqual(onlyReads(cells, [["rows"]]), cells, "a cell stays in its row and its place");
  let deep: unknown = "x";
  for (let i = 0; i < 100_000; i++) deep = [deep];
  assert.ok(JSON.stringify(onlyReads({ a: 1, deep }, [["a"], ["deep"]])).length < 200);
  assert.deepEqual(onlyReads({ __proto__: null, constructor: "x" }, [["toString"]]), {});
});

test("each part of an answer that may be about somebody says so, by its name or by what is in it", () => {
  const fields = answerFields({
    order: { customer: { phone: "+1" }, sent_at: null, paid: false, lines: [{ sku: "A", name: "Mate" }] },
    recent: [{ id: 1, address: "Main 1" }],
    contacts: [{ name: "Bob" }],
    visits: [{ reason: "Checkup", who: { first_name: "Bob" } }],
  });
  const people = Object.fromEntries(fields.map((f) => [f.path.join("."), f.people]));
  assert.deepEqual(people, {
    "order.customer.phone": [1, 2],
    "order.sent_at": [1],
    "order.paid": [1],
    "order.lines.sku": [1],
    "order.lines.name": [1],
    "recent.id": [1],
    "recent.address": [1],
    "contacts.name": [1],
    "visits.reason": [1],
    "visits.who.first_name": [1, 2],
  });
});

test("a list may be of anybody unless it shows it is of things; a part is somebody's by what is in it or its name", () => {
  const peopleIn = (answer: unknown) =>
    Object.fromEntries(answerFields(answer).map((f) => [f.path.join("."), f.people.length > 0]));
  for (const key of ["children", "hijos", "spouse", "receiver", "destinatario", "companions", "agenda", "residents"])
    assert.equal(peopleIn({ [key]: [{ name: "Bob", detail: "x" }] })[`${key}.detail`], true, key);
  for (const key of ["items", "products", "lineas", "servicios"])
    assert.equal(peopleIn({ [key]: [{ name: "Mate", quantity: 3, detail: "x" }] })[`${key}.detail`], false, key);
  for (const key of ["items", "waiting_line", "plan", "services", "options"])
    assert.equal(peopleIn({ [key]: [{ name: "Bob", detail: "x" }] })[`${key}.detail`], true, `${key} of people`);
  for (const more of [{ unit: "4B" }, { amount: 3000 }, { price: 3000 }])
    assert.equal(peopleIn({ items: [{ name: "Bob", ...more, detail: "x" }] })["items.detail"], true);
  for (const name of ["name", "nombre_completo", "displayName", "full name", "name_1", "alias", "hour"])
    assert.equal(peopleIn({ agenda: [{ [name]: "Bob", detail: "x" }] })["agenda.detail"], true, name);
  assert.equal(peopleIn({ next: { name: "Bob", detail: "x" } })["next.detail"], true);
  assert.equal(peopleIn({ week: { monday: { nombre_completo: "Bob", detail: "x" } } })["week.monday.detail"], true);
  assert.equal(peopleIn({ payment: { method: "card" } })["payment.method"], false);
  assert.deepEqual(peopleIn({ table: { columns: ["a"], rows: [["Bob", "x"]] } }), {
    "table.columns": true,
    "table.rows": true,
  });
  assert.deepEqual(peopleIn({ balances: { "C-77": 3, C78: 3 }, "C-79": 3, total: 3, delivered_at: "x" }), {
    "balances.C-77": true,
    "balances.C78": true,
    "C-79": true,
    total: false,
    delivered_at: false,
  });
  const order = answerFields({ order: { recipient_name: "Bob", state: "sent" } });
  assert.deepEqual(
    order.map((f) => f.people),
    [[1, 2], [1]],
    "the name is somebody else's also in an order of theirs",
  );
  const notes = Array.from({ length: 9 }, (_, id) => ({ id, note: "x" }));
  assert.equal(peopleIn({ recent: [...notes, { id: 9, note: "x", customer_name: "Bob" }] })["recent.note"], true);
  const long = Array.from({ length: 30_000 }, () => 1);
  const seen = peopleIn({ next: { note: "x" }, long });
  assert.equal(seen["next.note"], true, "not seen whole, so it may be");
  assert.deepEqual(answerFields({ ["k".repeat(201)]: [{ name: "Bob" }] }), [], "too long a name to be marked");
});
