// What APX keeps on disk, by area the owner knows, and clearing what it can rebuild (caches, old logs). The home's
// sizes come from a bounded walk in the background; the disk's free space is read on each call. See
// DECISIONS.md#d-185
import { z } from "zod";
import { deferMethod } from "./defer-method.ts";
import { schemaFields } from "./schema-fields.ts";

/** Areas of the APX home, each a set of its folders and files (apps/core/src/storage.ts says which). */
export const STORAGE_AREAS = [
  "data",
  "projects",
  "computers",
  "browser",
  "models",
  "logs",
  "caches",
  "backups",
  "other",
] as const;
export const StorageArea = z.enum(STORAGE_AREAS);
export type StorageArea = z.infer<typeof StorageArea>;

/** The volume holding the APX home, and whether it is running out. */
export const DiskStatus = z.object(
  schemaFields({
    free_bytes: () => z.number(),
    total_bytes: () => z.number(),
    /** Free space is under `threshold_bytes`: the panel says so until there is room again. */
    low: () => z.boolean(),
    threshold_bytes: () => z.number(),
  }),
);
export type DiskStatus = z.infer<typeof DiskStatus>;

export const StorageUsage = z.object(
  schemaFields({
    /** Being measured now: `areas` are from the last measure, or empty before the first. */
    measuring: () => z.boolean(),
    measured_at: () => z.string().optional(),
    /** The walk stopped at its cap (entries or time): the sizes are at least this much. */
    partial: () => z.boolean().optional(),
    total_bytes: () => z.number(),
    /** Biggest first; `freeable_bytes` is what clearing would remove from it. */
    areas: () =>
      z.array(
        z.object(
          schemaFields({
            id: () => StorageArea,
            bytes: () => z.number(),
            freeable_bytes: () => z.number(),
          }),
        ),
      ),
    /** What `storage.clear` frees now, as last measured. */
    freeable_bytes: () => z.number(),
    disk: () => DiskStatus.optional(),
  }),
);
export type StorageUsage = z.infer<typeof StorageUsage>;

/**
 * One of the agents' computers on this disk: the shared Lima VM APX manages (`agents`), or a test VM left under
 * `labs/` (`lab`). `id` is the core's own; a delete names it, never a path.
 */
export const StorageComputer = z.object(
  schemaFields({
    id: () => z.string(),
    kind: () => z.enum(["agents", "lab"]),
    /** The folder's name: shown for a lab only, the agents' computer is named by its kind. */
    name: () => z.string(),
    bytes: () => z.number(),
    /** On, starting or stopping: it cannot be deleted until it is off. */
    on: () => z.boolean(),
    /** `environments.stop` turns it off (the agents' computer while it runs). */
    can_turn_off: () => z.boolean().optional(),
    last_used_at: () => z.string().optional(),
  }),
);
export type StorageComputer = z.infer<typeof StorageComputer>;

/** A copy of the database kept in the backups folder (with its -wal/-shm beside it, counted in `bytes`). */
export const StorageBackup = z.object(
  schemaFields({
    id: () => z.string(),
    name: () => z.string(),
    bytes: () => z.number(),
    created_at: () => z.string(),
  }),
);
export type StorageBackup = z.infer<typeof StorageBackup>;

/** What compacting the chats' history did, and the database's size before and after. */
export const StoreCompaction = z.object(
  schemaFields({
    before_bytes: () => z.number(),
    after_bytes: () => z.number(),
    runs_trimmed: () => z.number(),
    runs_compacted: () => z.number(),
    outputs_dropped: () => z.number(),
    rows: () => z.number(),
    /** How the free space went back: bit by bit, a one-time rewrite, or not yet (too little free disk to rewrite). */
    reclaimed: () => z.enum(["incremental", "rebuilt", "not_enough_disk"]),
    /** The copy of the store written to the backups folder before anything was trimmed. */
    backup: () => z.string().optional(),
  }),
);
export type StoreCompaction = z.infer<typeof StoreCompaction>;

/** The ages the owner picks from for removing old things, in days. */
export const OLD_AGES = [30, 90, 180] as const;
export const OldAge = z.union([z.literal(30), z.literal(90), z.literal(180)]);
export type OldAge = z.infer<typeof OldAge>;

/** What removing things older than one age would free, as counted now. */
export const OldAgeUsage = z.object(
  schemaFields({
    days: () => OldAge,
    /** Files received or sent in chats: removed, their messages stay and say so. */
    files: () => z.number(),
    files_bytes: () => z.number(),
    /** Old files that stay because a pinned chat, a task, a sticker, an artifact, a note or a project uses them. */
    kept: () => z.number(),
    kept_bytes: () => z.number(),
    /** Output of finished commands; the job's row and the tool's result stay. */
    jobs: () => z.number(),
    jobs_bytes: () => z.number(),
  }),
);
export type OldAgeUsage = z.infer<typeof OldAgeUsage>;

/** Received files past 90 days that nothing uses: what removing them frees, and whether APX does it every day. */
export const OldUploads = z.object(
  schemaFields({
    days: () => z.number(),
    files: () => z.number(),
    files_bytes: () => z.number(),
    /** As old, but something still uses them: they stay. */
    kept: () => z.number(),
    kept_bytes: () => z.number(),
    /** Removed by themselves once a day (on unless the owner turned it off). */
    auto: () => z.boolean(),
  }),
);
export type OldUploads = z.infer<typeof OldUploads>;

/** A model file on this computer: what it is for, and whether something uses it now. */
export const StorageModel = z.object(
  schemaFields({
    id: () => z.string(),
    /** What it does, for the panel's words: transcribing voice notes. */
    purpose: () => z.enum(["transcription", "other"]),
    /** The model's own name (base, small, large-v3-turbo-q5_0) or the file's. */
    name: () => z.string(),
    bytes: () => z.number(),
    /** Voice notes are transcribed with it now: it cannot be deleted here. */
    in_use: () => z.boolean(),
    created_at: () => z.string(),
  }),
);
export type StorageModel = z.infer<typeof StorageModel>;

const ItemId = z
  .object(
    schemaFields({
      id: () => z.string().min(1).max(200),
    }),
  )
  .strict();
const Freed = z.object(
  schemaFields({
    freed_bytes: () => z.number(),
  }),
);

export const storageMethods = {
  /** The APX home by area and what clearing would free; `refresh` measures again now. */
  "storage.usage": deferMethod({
    params: () =>
      z
        .object({
          refresh: z.boolean().default(false),
        })
        .strict(),
    result: () => StorageUsage,
    effect: false,
  }),
  /** Free space on the disk holding the APX home: cheap, for the low-disk warning. */
  "storage.status": deferMethod({
    params: () => z.object({}).strict(),
    result: () => DiskStatus,
    effect: false,
  }),
  /** Removes only what APX rebuilds on its own (caches, rotated and old logs); never chats, memory or projects. */
  "storage.clear": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        freed_bytes: z.number(),
        files: z.number(),
      }),
    effect: true,
    access: "human",
  }),
  /**
   * Trims what the chats' history keeps beyond what any model can still read (whole outputs it already holds, old
   * turns far behind every chat's view), then gives the free space back to the disk. `apx doctor --fix` calls it.
   */
  "storage.compact": deferMethod({
    params: () => z.object({}).strict(),
    result: () => StoreCompaction,
    effect: true,
    access: "human",
  }),
  /** The agents' computers on this disk, each with its size and whether it is on. */
  "storage.computers.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        computers: z.array(StorageComputer),
      }),
    effect: false,
  }),
  /**
   * Deletes a computer the list named, with everything inside it; refused while it is on. The agents' computer is set
   * up again from scratch the next time an agent needs it.
   */
  "storage.computers.delete": deferMethod({
    params: () => ItemId,
    result: () => Freed,
    effect: true,
    access: "human",
  }),
  /** Copies of the database in the backups folder, newest first. */
  "storage.backups.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        backups: z.array(StorageBackup),
      }),
    effect: false,
  }),
  /** Deletes a backup copy the list named. */
  "storage.backups.delete": deferMethod({
    params: () => ItemId,
    result: () => Freed,
    effect: true,
    access: "human",
  }),
  /** What removing received files and command output older than each age would free; counted on each call. */
  "storage.old": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object(
        schemaFields({
          ages: () => z.array(OldAgeUsage),
          uploads: () => OldUploads.optional(),
          /** The count stopped at its cap: there may be more. */
          partial: () => z.boolean().optional(),
        }),
      ),
    effect: false,
  }),
  /**
   * Removes received and sent files and finished commands' output older than `days`. Messages stay and show the file
   * was removed; what a pinned chat, a task, a sticker, an artifact, a memory note or a project uses stays.
   */
  "storage.old.clear": deferMethod({
    params: () =>
      z
        .object({
          days: OldAge,
          files: z.boolean(),
          jobs: z.boolean(),
        })
        .strict(),
    result: () =>
      z.object(
        schemaFields({
          freed_bytes: () => z.number(),
          files: () => z.number(),
          jobs: () => z.number(),
        }),
      ),
    effect: true,
    access: "human",
  }),
  /** Removes received files past 90 days that nothing uses: the same choice the daily ageing makes. */
  "storage.uploads.clear": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object(
        schemaFields({
          freed_bytes: () => z.number(),
          files: () => z.number(),
        }),
      ),
    effect: true,
    access: "human",
  }),
  /** Turns the daily ageing of received files nothing uses on or off. */
  "storage.uploads.auto": deferMethod({
    params: () => z.object({ on: z.boolean() }).strict(),
    result: () => z.object({ on: z.boolean() }),
    effect: true,
    access: "human",
  }),
  /** Model files APX downloaded (the voice transcription model), each with what it is for. */
  "storage.models.list": deferMethod({
    params: () => z.object({}).strict(),
    result: () =>
      z.object({
        models: z.array(StorageModel),
      }),
    effect: false,
  }),
  /** Deletes a model the list named and nothing uses; it is downloaded again when it is set up again. */
  "storage.models.delete": deferMethod({
    params: () => ItemId,
    result: () => Freed,
    effect: true,
    access: "human",
  }),
} as const;
