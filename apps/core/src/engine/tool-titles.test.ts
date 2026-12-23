import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { createStore } from "../domain/store.ts";
import type { IMessageOps } from "../imessage.ts";
import { builtinTools } from "../server-wiring.ts";
import { documentTool } from "../tools/documents.ts";
import { imessageTools } from "../tools/imessage.ts";
import { SPANISH_TITLES, toolTitle } from "./tool-titles.ts";

const setup = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "apx-titles-"));
  const store = createStore(openDb(home), createBus());
  const tools = [...builtinTools(store, home, () => 0), ...imessageTools({} as IMessageOps), documentTool(store, home)];
  return { store, tools };
};

test("every built-in tool has a Spanish card title", () => {
  const { tools } = setup();
  const missing = tools.map((t) => t.name).filter((name) => !SPANISH_TITLES[name]);
  assert.deepEqual(missing, []);
});

test("titles follow the owner's language, Spanish by default", () => {
  const { store, tools } = setup();
  const post = tools.find((t) => t.name === "channel_post");
  assert.ok(post);
  assert.equal(toolTitle(store, post, { room: "#apx-help" }), "Publicó en #apx-help");
  store.settings.set("owner_language", "en");
  assert.equal(toolTitle(store, post, { room: "#apx-help" }), "Posted in #apx-help");
});

test("follow-up card titles describe each action in the owner's language", () => {
  const { store, tools } = setup();
  const followup = tools.find((t) => t.name === "chat_followup");
  assert.ok(followup);
  const cases = [
    ["create", "Programó una continuación", "Scheduled a follow-up"],
    ["list", "Revisó las continuaciones", "Looked at follow-ups"],
    ["cancel", "Canceló una continuación", "Canceled a follow-up"],
  ] as const;
  for (const [action, spanish] of cases) assert.equal(toolTitle(store, followup, { action }), spanish);
  for (const language of ["es", "en"]) {
    store.settings.set("owner_language", language);
    for (const [action, spanish, english] of cases)
      assert.equal(toolTitle(store, followup, { action }), language === "es" ? spanish : english);
  }
});

test("a skill's second file reads as that file, not as loading the skill again", () => {
  const { store, tools } = setup();
  const load = tools.find((t) => t.name === "load_skill");
  assert.ok(load);
  assert.equal(toolTitle(store, load, { name: "apx-artifacts" }), "Cargó la habilidad apx-artifacts");
  const ref = { name: "apx-artifacts", file: "references/update.md" };
  assert.equal(toolTitle(store, load, ref), "Leyó update.md de la habilidad apx-artifacts");
  store.settings.set("owner_language", "en");
  assert.equal(toolTitle(store, load, ref), "Read update.md from the skill apx-artifacts");
});

test("a title too long for its line says it goes on", () => {
  const { store, tools } = setup();
  const ask = tools.find((t) => t.name === "ask_owner");
  assert.ok(ask);
  const short = toolTitle(store, ask, { question: "¿La mesa o el taller?" });
  assert.equal(short, "Te preguntó: ¿La mesa o el taller?");
  const long = toolTitle(store, ask, {
    question: "¿Qué portada va en el catálogo: la de la mesa o la del taller nuevo?",
  });
  assert.match(long, /…$/);
});
