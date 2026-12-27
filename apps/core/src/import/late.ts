// Bringing things from Claude Code, Codex, Hermes and APX v1, loaded when the owner does it: most starts never do.
// See HISTORY.md#importers-load-late
import fs from "node:fs";
import { createRequire } from "node:module";
import { defer } from "../defer.ts";
import type { Store } from "../domain/store.ts";

const require = createRequire(import.meta.url);

const applyExtrasModule = () => require("./apply-extras.ts") as typeof import("./apply-extras.ts");
const hermesImportModule = () => require("./hermes-import.ts") as typeof import("./hermes-import.ts");
const hermesReadModule = () => require("./hermes-read.ts") as typeof import("./hermes-read.ts");
const nativeDigestModule = () => require("./native-digest.ts") as typeof import("./native-digest.ts");
const nativeExtrasModule = () => require("./native-extras.ts") as typeof import("./native-extras.ts");
const nativeImportModule = () => require("./native-import.ts") as typeof import("./native-import.ts");
const nativeSessionsModule = () => require("./native-sessions.ts") as typeof import("./native-sessions.ts");
const pageWidgetModule = () => require("./page-widget.ts") as typeof import("./page-widget.ts");
const v1Module = () => require("./v1.ts") as typeof import("./v1.ts");
const v1DataModule = () => require("./v1-data.ts") as typeof import("./v1-data.ts");
const v1SetupModule = () => require("./v1-setup.ts") as typeof import("./v1-setup.ts");
const v1TakeoverModule = () => require("./v1-takeover.ts") as typeof import("./v1-takeover.ts");

export const applyExtras = defer(() => applyExtrasModule().applyExtras);
export const applyHermes = defer(() => hermesImportModule().applyHermes);
export const hermesCard = defer(() => hermesImportModule().hermesCard);
export const hermesHome = defer(() => hermesImportModule().hermesHome);
export const hermesPlan = defer(() => hermesImportModule().hermesPlan);
export const shown = defer(() => hermesImportModule().shown);
export const readHermes = defer(() => hermesReadModule().readHermes);
export const digestChat = defer(() => nativeDigestModule().digestChat);
export const nativeExtras = defer(() => nativeExtrasModule().nativeExtras);
export const importedThread = defer(() => nativeImportModule().importedThread);
export const importSessions = defer(() => nativeImportModule().importSessions);
export const nativeProjects = defer(() => nativeImportModule().nativeProjects);
export const nativeSession = defer(() => nativeSessionsModule().nativeSession);
export const nativeSessions = defer(() => nativeSessionsModule().nativeSessions);
export const nativeTranscript = defer(() => nativeSessionsModule().nativeTranscript);
export const pageAsWidget = defer(() => pageWidgetModule().pageAsWidget);
export const importFromV1 = defer(() => v1Module().importFromV1);
export const jsonFile = defer(() => v1DataModule().jsonFile);
export const v1Projects = defer(() => v1DataModule().v1Projects);
export const importV1 = defer(() => v1SetupModule().importV1);
export const scanV1 = defer(() => v1SetupModule().scanV1);
export const takeOverV1 = defer(() => v1TakeoverModule().takeOverV1);
export const v1Answers = defer(() => v1TakeoverModule().v1Answers);

/** Set once the notes APX v1 left were marked (v1-memory-mark.ts). */
export const V1_NOTES_MARKED = "memory_v1_marked";

/** Marks the notes brought from APX v1, once per install; one without v1, or already marked, loads nothing. */
export function markV1Notes(store: Store, v1Home: string): { marked: number } | undefined {
  if (store.settings.get(V1_NOTES_MARKED) || !fs.existsSync(v1Home)) return undefined;
  return (require("./v1-memory-mark.ts") as typeof import("./v1-memory-mark.ts")).markV1Notes(store, v1Home);
}
