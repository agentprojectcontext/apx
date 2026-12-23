// What is left out of an agent's instructions once its project works with one (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { test } from "node:test";
import { sentencesOf } from "./hat-words.ts";

const NAMES = ["Vera", "Nilo", "Bruno", "Sol"];
const numbered = (text: string) => sentencesOf(text, NAMES).flatMap((s) => (s.n ? [s.text] : []));

test("only a sentence about the team has a number: not a limit, a fact, code, a table or anything else", () => {
  const text = [
    "# Review",
    "",
    "You are Vera. You answer to Nilo. Never publish anything.",
    "- Pass the work to Bruno. Say what fails.",
    "- Over 30 kg it needs a van: tell Bruno.",
    "- Leave it at nilo@example.com for Nilo.",
    "- Don't touch the prices.",
    "- Ask Nilo when a client is angry.",
    "```",
    "nilo --send",
    "```",
    "| Who | What |",
    "Nunca borres nada. Sin permiso de Nilo no se publica. Pasale el resto a Bruno.",
  ].join("\n");
  assert.deepEqual(numbered(text), [
    "You are Vera.",
    "You answer to Nilo.",
    "Pass the work to Bruno.",
    "Pasale el resto a Bruno.",
  ]);
  for (const s of sentencesOf(text, NAMES)) assert.equal(text.slice(s.start, s.end).trim(), s.text);
});

test("a limit is one in every language it can be written in", () => {
  for (const text of [
    "NEVER send it to Nilo.",
    "You can’t pay Bruno.",
    "Jamás le des precios a Sol.",
    "Prohibido publicar por Nilo.",
    "Consultá a Nilo si es caro.",
    "Só publique com Nilo, nunca antes.",
    "Ne publie rien avec Nilo.",
    "Non pubblicare con Nilo.",
    "Veröffentliche nichts ohne Nilo.",
  ])
    assert.deepEqual(numbered(text), [], text);
});

test("a name is one as it is written, and a team is one without names", () => {
  assert.deepEqual(
    numbered("Sol writes. The sol is out. Solution first. Work with the other agents. Hablá con el equipo."),
    ["Sol writes.", "Work with the other agents.", "Hablá con el equipo."],
  );
});
