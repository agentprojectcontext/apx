import assert from "node:assert/strict";
import test from "node:test";
import type { AttentionOffer } from "@apx/protocol";
import { askedWhy, choiceOf, formOf, gapOf, maybeOthers, wantsProof, whoseIsOpen } from "./choice.ts";

const input = (name: string, more = {}) => ({ name, required: true, personal: false, type: "string", ...more });
const offer = (o: Partial<AttentionOffer>): AttentionOffer => ({
  seen: "k",
  tool: "x",
  title: "X",
  reads: true,
  params: [],
  doubts: [],
  needs_proof: false,
  public_ok: false,
  ...o,
});
const start = { data: "own" as const, bind: [], fixed: {}, open: [], mode: "alone" as const, per_day: 30 };

test("an order looked up by its number cannot be allowed until what says whose it is was picked", () => {
  const o = offer({ params: [input("order")], needs_proof: true, suggested: { ...start, open: ["order"] } });
  const f = formOf(o);
  assert.ok(wantsProof(o, f) && !whoseIsOpen(o, f));
  assert.deepEqual(gapOf(o, f), { kind: "proof" });
  const proof = { path: ["order", "phone"], from: "phone" as const, country: "54", reads: [["order", "state"]] };
  assert.equal(gapOf(o, { ...f, proof }), undefined);
  assert.deepEqual(gapOf(o, { ...f, proof: { ...proof, reads: [] } }), { kind: "reads" });
  const { country: _none, ...bare } = proof;
  assert.deepEqual(gapOf(o, { ...f, proof: bare, noCountry: true }), { kind: "country" });
  assert.deepEqual(choiceOf(o, { ...f, proof }), { ...start, open: ["order"], proof });
});

test("a change nobody is tied to asks, whatever was picked; one that is tied may go alone", () => {
  const tied = { ...start, bind: [{ param: "phone", from: "phone" as const }], mode: "ask" as const, per_day: 5 };
  const o = offer({ reads: false, params: [input("phone", { personal: true })], suggested: tied });
  assert.equal(choiceOf(o, { ...formOf(o), mode: "alone" }).mode, "alone");
  const loose = offer({ reads: false, params: [input("note")], suggested: { ...tied, data: "public", bind: [] } });
  const f = { ...formOf(loose), mode: "alone" as const, fills: { note: { by: "chat" as const } } };
  assert.equal(askedWhy(loose, f), "untied");
  assert.equal(choiceOf(loose, f).mode, "ask");
  assert.equal(choiceOf(loose, f).data, "public");
  const locked = { ...o, always_asks: "cannot_undo" as const };
  assert.equal(choiceOf(locked, { ...formOf(locked), mode: "alone" }).mode, "ask");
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
