import assert from "node:assert/strict";
import test from "node:test";
import { dictationDraft, dictationSelection } from "./dictationDraft.ts";

test("a saved recognition boundary preserves manual corrections across reload", () => {
  const live = dictationDraft();
  live("Nota:", "Traé la tasa mañana");
  const edited = live("Nota: Traé la jarra mañana", "Traé la taza mañana con café");
  const recovered = dictationDraft(structuredClone(live.snapshot()));
  assert.equal(
    recovered(edited.text, "Traé la taza mañana con café y leche.").text,
    "Nota: Traé la jarra mañana con café y leche.",
  );
});

test("the tail can shrink during a revision without taking the writer's correction with it", () => {
  const paint = dictationDraft();
  assert.equal(paint("Nota:", "Traé la tasa mañana").text, "Nota: Traé la tasa mañana");
  const short = paint("Nota: Traé la jarra mañana", "Traé la t");
  assert.equal(short.text, "Nota: Traé la jarra");
  const more = paint(short.text, "Traé la taza mañana y el plano");
  assert.deepEqual(more, { text: "Nota: Traé la jarra mañana y el plano", live: "mañana y el plano" });
  const fixed = paint(more.text.replace("Nota:", "📌"), "Traé la taza mañana y el plato.");
  assert.equal(fixed.text, "📌 Traé la jarra mañana y el plato.");
});

test("cut, paste and deleting all provisional words protect the edit but allow later speech", () => {
  const paint = dictationDraft();
  paint("", "uno dos tres");
  assert.equal(paint("uno tres", "Uno dos tres cuatro").text, "uno tres cuatro");
  assert.equal(paint("", "Uno dos tres cuatro cinco").text, "cinco");
  assert.equal(paint("cinco\nMi texto", "Uno dos tres cuatro cinco seis").text, "cinco\nMi texto seis");
});

test("typing at the end of a partial word never duplicates its completion", () => {
  const paint = dictationDraft();
  paint("", "mi cua");
  assert.equal(paint("mi carpeta", "mi cuaderno azul").text, "mi carpeta azul");
});

test("pasting a repeated word at the end does not let the next revision replace it", () => {
  const paint = dictationDraft();
  paint("", "ok");
  assert.equal(paint("ok ok", "okay listo").text, "ok ok listo");
});

test("when nothing was understood remove only unedited preview, not typed text", () => {
  const paint = dictationDraft();
  paint("draft\n", "one two");
  assert.equal(paint("new draft\none two", "").text, "new draft\n");
  paint("typed", "some tea");
  assert.equal(paint("typed more tea", "").text, "typed more");
});

test("only follow the last line for an end caret, not a selection or earlier edit", () => {
  assert.deepEqual(dictationSelection("abc", "abc def", 3, 3), { start: 7, end: 7, follow: true });
  assert.deepEqual(dictationSelection("abc", "abc def", 1, 3), { start: 1, end: 3, follow: false });
  assert.deepEqual(dictationSelection("a cat", "the cat", 2, 5), { start: 4, end: 7, follow: false });
  assert.deepEqual(dictationSelection("a cat", "a cat ran", 2, 2), { start: 2, end: 2, follow: false });
});
