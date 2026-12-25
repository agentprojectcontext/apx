import assert from "node:assert/strict";
import test from "node:test";
import type { AttentionOffer, AttentionTool } from "@apx/protocol";
import { choiceOf, formOf, gapOf, maybeOthers, wantsProof, whoseWays, withWhose } from "./choice.ts";

const input = (name: string, more = {}) => ({
  name,
  required: true,
  personal: false,
  sayable: true,
  type: "string",
  ...more,
});
const offer = (o: Partial<AttentionOffer>): AttentionOffer => ({
  seen: "k",
  tool: "x",
  title: "X",
  reads: true,
  params: [],
  doubts: [],
  needs_proof: false,
  public_ok: false,
  told_ok: true,
  cannot_undo: false,
  ...o,
});
const start = { data: "own" as const, bind: [], fixed: {}, open: [], mode: "alone" as const, per_day: 30 };

test("an order looked up by its number cannot be allowed until what says whose it is was picked", () => {
  const o = offer({ params: [input("order")], needs_proof: true, suggested: { ...start, open: ["order"] } });
  const f = formOf(o);
  assert.ok(wantsProof(o, f));
  assert.deepEqual(whoseWays(o), ["own", "told"]);
  assert.deepEqual(gapOf(o, f), { kind: "proof" });
  const proof = { path: ["order", "phone"], from: "phone" as const, country: "54", reads: [["order", "state"]] };
  assert.equal(gapOf(o, { ...f, proof }), undefined);
  assert.deepEqual(gapOf(o, { ...f, proof: { ...proof, reads: [] } }), { kind: "reads" });
  const { country: _none, ...bare } = proof;
  assert.deepEqual(gapOf(o, { ...f, proof: bare, noCountry: true }), { kind: "country" });
  assert.deepEqual(choiceOf(o, { ...f, proof }), { ...start, open: ["order"], proof });
});

test("a change goes alone when the owner says so, tied to who writes or by what the agent is told", () => {
  const tied = { ...start, bind: [{ param: "phone", from: "phone" as const }], mode: "ask" as const, per_day: 5 };
  const params = [input("phone", { personal: true }), input("day")];
  const o = offer({ reads: false, cannot_undo: true, params, suggested: { ...tied, open: ["day"] } });
  assert.deepEqual(whoseWays(o), ["own", "told"]);
  assert.equal(choiceOf(o, { ...formOf(o), mode: "alone" }).mode, "alone");
  const f = withWhose(o, formOf(o), "told");
  assert.deepEqual(choiceOf(o, f), { ...tied, data: "told", bind: [], open: ["phone", "day"] });
  assert.deepEqual(choiceOf(o, withWhose(o, f, "own")), { ...tied, open: ["day"] });
  // What was written for them while going by the chat does not stand in for who writes.
  const fixed = { ...f, fills: { ...f.fills, phone: { by: "value" as const, value: "1" } } };
  assert.deepEqual(choiceOf(o, withWhose(o, fixed, "own")).bind, tied.bind);
  const money = { ...o, always_asks: "money" as const };
  assert.equal(choiceOf(money, { ...formOf(money), mode: "alone" }).mode, "ask");
});

test("one that only goes by the chat opens so, and so does a change allowed before with nobody tied", () => {
  const only = offer({ params: [input("phone", { personal: true })] });
  assert.deepEqual([whoseWays(only), formOf(only).data], [["told"], "told"]);
  assert.deepEqual(choiceOf(only, formOf(only)).open, ["phone"]);
  const change = offer({
    reads: false,
    params: [input("note")],
    suggested: { ...start, data: "told", open: ["note"] },
  });
  const had = { choice: { ...start, data: "public", open: ["note"], mode: "ask" } } as unknown as AttentionTool;
  assert.deepEqual([formOf(change, had).data, formOf(change, had).mode], ["told", "ask"]);
  const raw = offer({ params: [input("sql", { sayable: false, required: false }), input("day")] });
  assert.deepEqual(choiceOf(raw, formOf(raw)).open, ["day"]);
});

test("what is always the same goes as its input takes it, and an input nobody fills in is missing", () => {
  const o = offer({
    params: [input("branch", { type: "integer" }), input("note", { required: false })],
    suggested: { ...start, data: "public" },
  });
  const f = formOf(o);
  assert.deepEqual(gapOf(o, f), { kind: "input", param: "branch" });
  assert.deepEqual(gapOf(o, { ...f, fills: { branch: { by: "value", value: "two" } } }), {
    kind: "input",
    param: "branch",
  });
  assert.deepEqual(choiceOf(o, { ...f, fills: { branch: { by: "value", value: "2" } } }).fixed, { branch: 2 });
  assert.deepEqual(gapOf(o, { ...f, perDay: "0", fills: { branch: { by: "chat" } } }), { kind: "times" });
});

test("what may be about somebody else starts unmarked, and the part that says whose it is does not", () => {
  const at = (path: string, people: number[]) => ({ path: path.split("."), value: "x", people });
  const proof = ["order", "customer", "phone"];
  assert.equal(maybeOthers(at("order.state", [1]), proof), false);
  assert.equal(maybeOthers(at("order.customer.name", [1, 2]), proof), false);
  assert.equal(maybeOthers(at("order.lines.sku", [1]), proof), false);
  assert.equal(maybeOthers(at("order.courier.phone", [1, 2]), proof), true);
  assert.equal(maybeOthers(at("recent.address", [1]), proof), true);
  assert.equal(maybeOthers(at("page", []), proof), false);
});
