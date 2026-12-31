import assert from "node:assert/strict";
import { test } from "node:test";
import type { AttentionOffer } from "@apx/protocol";
import { offerGroups } from "./offerGroups.ts";

const offer = (tool: string, fields: Partial<AttentionOffer> = {}): AttentionOffer =>
  ({
    tool,
    seen: tool,
    title: tool,
    reads: true,
    params: [],
    suggested: {},
    doubts: [],
    needs_proof: false,
    public_ok: true,
    told_ok: false,
    cannot_undo: false,
    ...fields,
  }) as unknown as AttentionOffer;
const names = (list: AttentionOffer[]) => list.map((o) => o.tool);

test("a service's tools are told apart by what the owner has to know, the simplest first", () => {
  const g = offerGroups([
    offer("proof", { needs_proof: true }),
    offer("wipe", { reads: false }),
    offer("files", { blocked: "files" as never }),
    offer("hours"),
    offer("mine", { reads: false, allowed: "grant_1" }),
  ]);
  assert.deepEqual(names(g.has), ["mine"]);
  assert.deepEqual(names(g.looks), ["hours", "proof"]);
  assert.deepEqual(names(g.changes), ["wipe"]);
  assert.deepEqual(names(g.blocked), ["files"]);
});

test("a search finds by any word, with or without accents, in every group", () => {
  const list = [
    offer("a", { title: "Consultar menú" }),
    offer("b", { title: "Borrar menú", reads: false }),
    offer("c"),
  ];
  const g = offerGroups(list, "MENU");
  assert.deepEqual([names(g.looks), names(g.changes)], [["a"], ["b"]]);
  assert.deepEqual(names(offerGroups(list, "menu consultar").looks), ["a"]);
});
