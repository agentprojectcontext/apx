// Old files received or sent in chats, for the owner's cleanup by age in Settings › Storage: which ones something
// still holds, and forgetting the removed ones while their messages stay and say so. See DECISIONS.md#d-291
import type { Part } from "@apx/protocol";
import { sql as raw } from "kysely";
import { qb, type Sql } from "./sql.ts";

export type AgedMedia = { id: string; path: string; bytes: number; created_at: string; thread_id: string | null };

/** A media id or a file name (an upload's file is `<uuid>.<ext>`) as text may quote it. */
const REFERENCE = /med_[0-9a-z]{6,40}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export function mediaAgingRepo({ one, all, run, tx }: Sql) {
  return {
    /** Whether any kept file is from before `before`: worth telling the owner they can clean by age. */
    anyOlderThan(before: string): boolean {
      return one(qb.selectFrom("media").select("id").where("created_at", "<", before).limit(1)) !== undefined;
    },
    /** Every media row made before `before`, oldest first; the caller keeps those in its folders. */
    olderThan(before: string): AgedMedia[] {
      return all(
        qb
          .selectFrom("media")
          .select(["id", "path", "bytes", "created_at", "thread_id"])
          .where("created_at", "<", before)
          .orderBy("created_at"),
      );
    },
    /**
     * Ids something else holds: a task's snapshot or draft, a sticker, a file in a pinned chat or in one with a turn
     * running, waiting for an answer or promised later (its own or shown there).
     */
    held(): Set<string> {
      const ids = new Set<string>();
      for (const r of all(qb.selectFrom("task_attachments").select("media_id"))) ids.add(r.media_id);
      for (const r of all(qb.selectFrom("task_uploads").select("media_id"))) ids.add(r.media_id);
      for (const r of all(qb.selectFrom("stickers").select("media_id"))) ids.add(r.media_id);
      const kept = qb
        .selectFrom("threads")
        .select("id")
        .where("pinned", "=", 1)
        .union(
          qb
            .selectFrom("runs")
            .select("thread_id as id")
            .where("state", "in", ["queued", "submitted", "working", "input-required"]),
        )
        .union(qb.selectFrom("pending_inputs").select("thread_id as id").where("state", "=", "pending"))
        .union(
          qb.selectFrom("chat_continuations").select("thread_id as id").where("state", "in", ["pending", "admitted"]),
        );
      for (const r of all(qb.selectFrom("media").select("id").where("thread_id", "in", kept))) ids.add(r.id);
      for (const r of all(
        qb
          .selectFrom("message_media as mm")
          .innerJoin("messages as m", "m.id", "mm.message_id")
          .select("mm.media_id")
          .where("m.thread_id", "in", kept),
      ))
        ids.add(r.media_id);
      return ids;
    },
    /** Of these ids (at most a few hundred), the ones a message opens as a document in the side panel. */
    documents(ids: string[]): Set<string> {
      const out = new Set<string>();
      if (!ids.length) return out;
      const wanted = new Set(ids);
      for (const r of all(
        qb
          .selectFrom("message_media as mm")
          .innerJoin("messages as m", "m.id", "mm.message_id")
          .select("m.parts")
          .where("mm.media_id", "in", ids)
          .where("m.parts", "like", '%"document"%'),
      )) {
        try {
          for (const p of JSON.parse(r.parts) as Part[])
            if (p.type === "file" && p.document && wanted.has(p.media_id)) out.add(p.media_id);
        } catch {}
      }
      return out;
    },
    /**
     * Media ids and file names quoted by artifacts, memory notes, projects' own notes and context, routines, flows
     * (their steps, drafts and tables), extensions' settings, workflows and messages not yet delivered.
     */
    quoted(): Set<string> {
      const words = new Set<string>();
      const take = (text: string | null) => {
        for (const m of text?.matchAll(REFERENCE) ?? []) words.add(m[0].toLowerCase());
      };
      for (const r of all(qb.selectFrom("surfaces").select(["html", "state"]))) {
        take(r.html);
        take(r.state);
      }
      for (const r of all(qb.selectFrom("routines").select(["prompt", "pre_command", "post_command", "action"]))) {
        take(r.prompt);
        take(r.pre_command);
        take(r.post_command);
        take(r.action);
      }
      for (const r of all(qb.selectFrom("flows").select(["action", "predicates"]))) {
        take(r.action);
        take(r.predicates);
      }
      for (const r of all(qb.selectFrom("flow_graph_drafts").select("graph"))) take(r.graph);
      for (const r of all(qb.selectFrom("flow_graph_revisions").select("graph"))) take(r.graph);
      for (const r of all(qb.selectFrom("flow_rows").select("value"))) take(r.value);
      for (const r of all(qb.selectFrom("flow_tables").select("value"))) take(r.value);
      for (const r of all(qb.selectFrom("extensions").select("settings"))) take(r.settings);
      for (const r of all(
        qb.selectFrom("workflows").select("plan").where("state", "not in", ["done", "failed", "canceled"]),
      ))
        take(r.plan);
      for (const r of all(
        qb.selectFrom("outbox").select("body").where("state", "in", ["pending", "queued", "sending"]),
      ))
        take(r.body);
      for (const r of all(qb.selectFrom("memories").select("text").where("forgotten_at", "is", null))) take(r.text);
      for (const r of all(qb.selectFrom("projects").select(["memory_md", "context", "description", "blob"]))) {
        take(r.memory_md);
        take(r.context);
        take(r.description);
        take(r.blob);
      }
      return words;
    },
    /**
     * The files (a few hundred at most) are gone from disk: their rows go, and every message that showed one keeps the part, marked removed,
     * so the chat still says what was there.
     */
    forget(ids: string[], at: string): void {
      if (!ids.length) return;
      const gone = new Set(ids);
      tx(() => {
        const shown = all(
          qb
            .selectFrom("messages")
            .select(["id", "parts"])
            .where("id", "in", qb.selectFrom("message_media").select("message_id").where("media_id", "in", ids)),
        );
        for (const m of shown) {
          let parts: Part[];
          try {
            parts = JSON.parse(m.parts) as Part[];
          } catch {
            continue;
          }
          const next = parts.map((p) =>
            (p.type === "image" || p.type === "audio" || p.type === "file") &&
            p.media_id &&
            gone.has(p.media_id) &&
            !p.removed_at
              ? { ...p, removed_at: at }
              : p,
          );
          run(
            qb
              .updateTable("messages")
              .set({ parts: JSON.stringify(next) })
              .where("id", "=", m.id),
          );
        }
        run(qb.deleteFrom("media").where("id", "in", ids));
      });
    },
    /** A page of commands after `after` by id: when each ended (or started), null while it still runs. */
    jobEnds(after: string, limit: number): { id: string; at: string | null }[] {
      return all(
        qb
          .selectFrom("jobs")
          .select([
            "id",
            raw<string | null>`case when state = 'working' then null else coalesce(ended_at, started_at) end`.as("at"),
          ])
          .where("id", ">", after)
          .orderBy("id")
          .limit(limit),
      );
    },
  };
}

export type MediaAgingRepo = ReturnType<typeof mediaAgingRepo>;
