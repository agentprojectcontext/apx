// Bringing things from Claude Code, Codex, Hermes and APX v1, loaded when the owner does it: most starts never do.
// See HISTORY.md#importers-load-late
import fs from "node:fs";
import { createRequire } from "node:module";
import { defer } from "../defer.ts";
import type { Store } from "../domain/store.ts";

const require = createRequire(import.meta.url);

// Taken out of the module by name: the only form in which `pnpm check:dead` sees that its export is used.

export const applyExtras = defer(() => {
  const { applyExtras }: typeof import("./apply-extras.ts") = require("./apply-extras.ts");
  return applyExtras;
});
export const applyHermes = defer(() => {
  const { applyHermes }: typeof import("./hermes-import.ts") = require("./hermes-import.ts");
  return applyHermes;
});
export const hermesCard = defer(() => {
  const { hermesCard }: typeof import("./hermes-import.ts") = require("./hermes-import.ts");
  return hermesCard;
});
export const hermesHome = defer(() => {
  const { hermesHome }: typeof import("./hermes-import.ts") = require("./hermes-import.ts");
  return hermesHome;
});
export const hermesPlan = defer(() => {
  const { hermesPlan }: typeof import("./hermes-import.ts") = require("./hermes-import.ts");
  return hermesPlan;
});
export const shown = defer(() => {
  const { shown }: typeof import("./hermes-import.ts") = require("./hermes-import.ts");
  return shown;
});
export const readHermes = defer(() => {
  const { readHermes }: typeof import("./hermes-read.ts") = require("./hermes-read.ts");
  return readHermes;
});
export const digestChat = defer(() => {
  const { digestChat }: typeof import("./native-digest.ts") = require("./native-digest.ts");
  return digestChat;
});
export const nativeExtras = defer(() => {
  const { nativeExtras }: typeof import("./native-extras.ts") = require("./native-extras.ts");
  return nativeExtras;
});
export const importedThread = defer(() => {
  const { importedThread }: typeof import("./native-import.ts") = require("./native-import.ts");
  return importedThread;
});
export const importSessions = defer(() => {
  const { importSessions }: typeof import("./native-import.ts") = require("./native-import.ts");
  return importSessions;
});
export const nativeProjects = defer(() => {
  const { nativeProjects }: typeof import("./native-import.ts") = require("./native-import.ts");
  return nativeProjects;
});
export const nativeSession = defer(() => {
  const { nativeSession }: typeof import("./native-sessions.ts") = require("./native-sessions.ts");
  return nativeSession;
});
export const nativeSessions = defer(() => {
  const { nativeSessions }: typeof import("./native-sessions.ts") = require("./native-sessions.ts");
  return nativeSessions;
});
export const nativeTranscript = defer(() => {
  const { nativeTranscript }: typeof import("./native-sessions.ts") = require("./native-sessions.ts");
  return nativeTranscript;
});
export const pageAsWidget = defer(() => {
  const { pageAsWidget }: typeof import("./page-widget.ts") = require("./page-widget.ts");
  return pageAsWidget;
});
export const importFromV1 = defer(() => {
  const { importFromV1 }: typeof import("./v1.ts") = require("./v1.ts");
  return importFromV1;
});
export const jsonFile = defer(() => {
  const { jsonFile }: typeof import("./v1-data.ts") = require("./v1-data.ts");
  return jsonFile;
});
export const v1Projects = defer(() => {
  const { v1Projects }: typeof import("./v1-data.ts") = require("./v1-data.ts");
  return v1Projects;
});
export const importV1 = defer(() => {
  const { importV1 }: typeof import("./v1-setup.ts") = require("./v1-setup.ts");
  return importV1;
});
export const scanV1 = defer(() => {
  const { scanV1 }: typeof import("./v1-setup.ts") = require("./v1-setup.ts");
  return scanV1;
});
export const takeOverV1 = defer(() => {
  const { takeOverV1 }: typeof import("./v1-takeover.ts") = require("./v1-takeover.ts");
  return takeOverV1;
});
export const v1Answers = defer(() => {
  const { v1Answers }: typeof import("./v1-takeover.ts") = require("./v1-takeover.ts");
  return v1Answers;
});

/** Set once the notes APX v1 left were marked (v1-memory-mark.ts). */
export const V1_NOTES_MARKED = "memory_v1_marked";

/** Marks the notes brought from APX v1, once per install; one without v1, or already marked, loads nothing. */
export function markV1Notes(store: Store, v1Home: string): { marked: number } | undefined {
  if (store.settings.get(V1_NOTES_MARKED) || !fs.existsSync(v1Home)) return undefined;
  return (require("./v1-memory-mark.ts") as typeof import("./v1-memory-mark.ts")).markV1Notes(store, v1Home);
}
