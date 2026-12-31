// The words that open the gates on work apart, in Spanish and English: a plain yes and an ask for work apart. What is
// neither leaves a card (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksSeparateWork, holdAsked, saysYes } from "./owner-intent.ts";

const AGENTS = ["Bruno", "Vera", "Mobile", "Web", "Max"];
const asks = (...words: string[]) => asksSeparateWork(words, AGENTS);

test("words that ask for work apart, or give it to an agent by name", () => {
  for (const text of [
    "delegalo",
    "Que lo haga Bruno",
    "hacelo en paralelo",
    "Hacer una sesión aparte, una tarea aparte, lo que quieras",
    "pasáselo al equipo",
    "make it a task",
    "hand it over to the QA agent",
    "start a session for this",
    "ask vera",
    "run these in parallel",
    "fan it out",
    // What the documentation tells the owner to say.
    "start a new session of yours and let's go on with this apart",
    "abrí una sesión nueva tuya y seguimos esto aparte",
    "make it a task in the shop",
    "pasalo a una tarea de la tienda",
    "pasalo a una tarea del proyecto",
    "have Bruno do it",
    "in parallel",
    "hand it over",
    "pasáselo",
    "start two workers",
    "start four slow workers",
    "ask three staggered workers",
    "usá cuatro ayudantes",
    "Consult both helpers",
    "repartilo entre dos ayudantes",
    "open a task for it",
    "have Vera check the ledger totals",
    "can you ask Vera to check",
    "request the numbers from Vera",
    "que Bruno revise el pipeline",
    "Pedile a Bruno que lo mire",
    "asignáselo a Vera",
    "delegate this to Vera",
    "delegate the totals",
    "que Vera lo retome",
    "hand Vera the cut",
    "consult it read-only with a helper",
    "que lo revise otro agente",
    "leé la página y abrí una sesión para el viaje",
    "podés abrir una sesión nueva?",
    "quiero que abras una sesión para el CRM",
    "nueva sesión para esto",
    "do this in a new chat",
    "usá ayudantes para el precio",
    "en paralelo, revisá los dos",
    "@mobile fijate esto",
    "no lo hagas vos, delegalo",
    // As people type: a slip in the verb, no accents, after something else.
    "incia una sesión nueva con este sombrero",
    "Tenemos creado el proyecto acme con un agente e incia una sesion nueva con este sombrero",
    'Tenemos crea proyecto acme con un agente e incia una sesión nueva con este sombreo nuevo con esre medido "Recupera la información. Tengo que mandar a imprimir." Una sesión, no una tarea. Así charlo con el',
    "ya está el proyecto y abre un chat nuevo para esto",
    "Una sesión, no una tarea. Así charlo con él",
    "Don't do it here, open a new session",
  ])
    assert.equal(asks(text), true, text);
});

test("a denied ask, a telling sentence or a name said in passing asks for nothing", () => {
  for (const text of [
    "hacelo vos, no lo delegues",
    "no abras otra sesión, hacelo acá",
    "sin abrir otra tarea, mirá esto",
    "en vez de una sesión nueva, hacelo en este chat",
    "no quiero que Bruno lo haga",
    "nunca se lo pases a Vera",
    "don't hand it off",
    "don\u2019t open a new task",
    "don't, please, open a new session",
    "not a new session please",
    "do not ask Vera",
    "ayer tuve una sesión larga con el cliente",
    "en otra sesión me dijiste que sí",
    "es una tarea fácil: renombrá el archivo",
    "la tarea nueva que me pasaron es rara",
    "hacé la tarea que te pasé",
    "el cron corre y crea una tarea por día",
    "el login valida y crea una sesión nueva",
    "cuando entra un usuario valida y crea una sesión nueva",
    "tenemos un agente y no abras una sesión nueva",
    "los tests corren en paralelo",
    "restart the workers",
    "start two background workers in the queue config",
    "add a service worker to the site",
    "don't start four slow workers",
    "delegate to the parent class in onClick",
    "the delegate is never called",
    "Create a task list component",
    "arreglá la app mobile",
    "la web está caída",
    "ask mobile users what they think",
    "use max 3 retries",
    "I asked Vera yesterday",
    "let Vera know I am late",
    "Bruno me mandó un mail",
    "pasáselo al cliente",
    "Matias dice que no funciona enviar videos por flujos. Podes revisarlo y hacerlo andar?",
    "Dale vamos con las pendientes todas",
    "¿Por qué pasó esto?",
    "Exacto",
    "the brunoise is ready",
    "the helpers.ts file is wrong",
    "Hacelo acá: «Revisión con Bruno».",
    'Do it here: "Open a task with Vera".',
  ])
    assert.equal(asks(text), false, text);
});

test("an agent called like a role or an everyday word is asked for with @, and never by the bare word", () => {
  const helper = (text: string) => asksSeparateWork([text], ["Helper"]);
  assert.equal(helper("Ask Helper to check the ledger totals"), false);
  assert.equal(helper("@Helper check the ledger totals"), true);
});

test("the last message that says either way decides", () => {
  assert.equal(asks("que lo haga Bruno", "no, hacelo acá"), false);
  assert.equal(asks("que lo haga Bruno", "y fijate la fecha"), true);
  assert.equal(asks("hacelo acá", "mejor abrí una tarea"), true);
});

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
