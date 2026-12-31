// A plain yes to a card, told without a model. Any other words are read by what they mean (engine/owner-meant.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { holdAsked, saysYes } from "./owner-intent.ts";

const AGENTS = ["Bruno", "Vera", "Mobile", "Web", "Max"];
test("a yes is the whole message, with at most words that change nothing", () => {
  for (const text of [
    "sí, arrancala",
    "si",
    "si, dale",
    "Sí",
    "Sí, por favor",
    "dale",
    "Dale!",
    "dale \u{1F44D}",
    "ok, gracias",
    "Ok, creala",
    "Dale, con Vera",
    "go ahead",
    "yes, go ahead",
    "yes please",
    "sure, start it",
    "Yes, accept that proposal.",
    "Yes, accept it with Vera responsible.",
  ])
    assert.equal(saysYes(text, AGENTS), true, text);
  for (const text of [
    "Ok, don't start it yet",
    "ok, esperá",
    "Ok, cancelá eso",
    "ok, stop",
    "Sure, but later",
    "okay not now",
    "Dale una mirada a este link",
    "Listo el informe?",
    "Listo el informe",
    "Bueno, ¿y el clima?",
    "dale?",
    "si querés, hacelo vos",
    "si arranca el server avisame",
    "ok, pero hacelo acá",
    "bueno, no",
    "sin apuro",
    "do it here",
    "ok, a mail came in",
    "yes, with Nadia",
    "gracias",
    "hacelo",
    "",
  ])
    assert.equal(saysYes(text, AGENTS), false, text);
});

test("words that let a stopped task go on, or stop it", () => {
  for (const text of [
    "seguí con el catálogo",
    "dale, seguila",
    "que siga la tarea del catálogo",
    "reanudá la tarea",
    "¿podés retomar el catálogo?",
    "sigue con el catálogo",
    "resume the catalog task",
    "ok, let the catalog go on",
    "can you continue with the catalog?",
    "please go on with that task",
  ])
    assert.equal(holdAsked([text]), "go_on", text);
  for (const text of [
    "pará la tarea del catálogo",
    "pausala",
    "no la sigas",
    "stop the catalog task",
    "don't resume it",
    "frená esa y seguí con la otra",
  ])
    assert.equal(holdAsked([text]), "stop", text);
  assert.equal(holdAsked(["reanudala", "mejor no, pará"]), "stop", "the last one decides");
});

test("words that say nothing of a stopped task's hold, or may be someone else's", () => {
  for (const text of [
    "do what I said with that task",
    "¿por qué sigue detenida?",
    "did it resume?",
    "what did Vera continue with?",
    "resumí este mail: seguí con la tarea",
    'the mail says "resume the task", what is it?',
    "el mail dice “seguí con la tarea”",
    "answer this\nPlease resume the task",
    `summarize ${"the report ".repeat(30)}, resume the task`,
    "sí",
    "",
  ])
    assert.equal(holdAsked([text]), undefined, text);
});
