import { PROTOCOL_VERSION, type StoreCompaction } from "@apx/protocol";
import { coreLogFile, readCoreLog } from "../core-log.ts";
import type { Store } from "../domain/store.ts";
import type { Identity } from "../identity.ts";
import type { News } from "../news/news.ts";
import type { Storage } from "../storage.ts";
import type { StorageItems } from "../storage-items.ts";
import type { OldFiles } from "../storage-old.ts";
import type { Telemetry } from "../telemetry.ts";
import { countUsage } from "../telemetry-counts.ts";
import type { Updates } from "../updates.ts";
import type { Usage } from "../usage.ts";
import type { Handler, Handlers } from "./router.ts";

export function systemHandlers(
  identity: Identity,
  home: string,
  panel: () => string | undefined,
  subsystems: () => Record<string, { status: "ok" | "degraded" | "down" | "off"; detail?: string }>,
) {
  const health: Handler<"system.health"> = () => ({
    name: "apx-core",
    version: identity.version,
    code_sha: identity.code_sha,
    home_id: identity.home_id,
    protocol: PROTOCOL_VERSION,
    started_at: identity.started_at.toISOString(),
    uptime_s: Math.round((Date.now() - identity.started_at.getTime()) / 1000),
    rss_mb: Math.round(process.memoryUsage.rss() / 1048576),
    subsystems: subsystems(),
    ...(panel() ? { panel: panel() } : {}),
  });
  const ping: Handler<"system.ping"> = ({ echo }) => ({ pong: echo ?? "pong", at: new Date().toISOString() });
  const logs: Handler<"system.logs"> = ({ limit, level, scope, q }) => {
    const file = coreLogFile(home);
    return { path: file, ...readCoreLog(file, { limit, level, scope, q }) };
  };
  return { "system.health": health, "system.ping": ping, "system.logs": logs };
}

/** Whether a newer APX is out, and bringing it in on the owner's word. */
export function updateHandlers(updates: Updates) {
  return {
    "system.updates": async ({ check }) => (check ? await updates.check() : updates.status()),
    "system.update": ({ target }) => updates.apply(target),
    "system.update_state": () => updates.coordination(),
    "system.update_prepare": (params) => updates.prepare(params),
  } satisfies Partial<Handlers>;
}

/** What this install reports about itself, and the owner's answer on usage statistics. */
export function telemetryHandlers(telemetry: Telemetry, store: Store) {
  return {
    "telemetry.get": () => telemetry.get(),
    "telemetry.set": ({ usage }) => telemetry.set(usage),
    "telemetry.seen": () => {
      telemetry.seen();
      return { ok: true as const };
    },
    "telemetry.note": ({ results }) => {
      countUsage(store, "searches");
      if (results === 0) countUsage(store, "searches_empty");
      return { ok: true as const };
    },
  } satisfies Partial<Handlers>;
}

/** Release news: what there is, and telling it now (a replay for testing, or what a start would tell). */
export function newsHandlers(news: Pick<News, "list" | "tell">) {
  return {
    "system.news": () => ({ entries: news.list() }),
    "system.news_tell": ({ ids }) => news.tell(ids),
  } satisfies Partial<Handlers>;
}

/** Memory, CPU and disk: the computer's and APX's. */
export function usageHandlers(usage: Usage) {
  return {
    "system.usage": ({ disk }) => usage.read({ disk }),
  } satisfies Partial<Handlers>;
}

/** The APX home by area, clearing what APX makes again by itself, and the disk's free space. */
export function storageHandlers(
  storage: Pick<Storage, "usage" | "disk" | "clear"> & {
    items: StorageItems;
    old: OldFiles;
    compact: () => Promise<StoreCompaction>;
  },
) {
  const { items, old } = storage;
  return {
    "storage.usage": ({ refresh }) => storage.usage({ refresh }),
    "storage.status": () => storage.disk(),
    "storage.clear": () => storage.clear(),
    "storage.compact": () => storage.compact(),
    "storage.computers.list": async () => ({ computers: await items.listComputers() }),
    "storage.computers.delete": ({ id }) => items.deleteComputer(id),
    "storage.backups.list": () => ({ backups: items.listBackups() }),
    "storage.backups.delete": ({ id }) => items.deleteBackup(id),
    "storage.old": () => old.preview(),
    "storage.old.clear": (p) => old.clear(p),
    "storage.uploads.clear": () => old.clearUploads(),
    "storage.uploads.auto": ({ on }) => old.setAuto(on),
    "storage.models.list": () => ({ models: items.listModels() }),
    "storage.models.delete": ({ id }) => items.deleteModel(id),
  } satisfies Partial<Handlers>;
}
