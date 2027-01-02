// Memory: short notes agents keep between threads, scoped to the owner (global), a project or one agent, searched
// with SQLite's full-text index.
import { createHash } from "node:crypto";
import type { Memory, MemoryEvidence, MemoryScope } from "@apx/protocol";
import { type ExpressionBuilder, sql as raw, type Selectable } from "kysely";
import type { Database, MemoriesTable } from "../db/schema.ts";
import { absoluteDates, duplicateMemory, memoryKey, memoryText, sameMemoryText } from "./memory-content.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";

// The column `pending` holds what the protocol calls `apart`: never standing. An earlier version set it on the notes
// that waited for the owner's yes, which nobody vouched for either (DECISIONS.md#d-328).
const toMemory = (r: Selectable<MemoriesTable>): Memory => ({
  id: r.id,
  scope: r.scope as MemoryScope,
  ...opt("project_id", r.project_id),
  ...opt("agent_id", r.agent_id),
  text: r.text,
  revision: r.revision,
  ...(r.kind ? { kind: r.kind as NonNullable<Memory["kind"]> } : {}),
  ...(r.evidence ? { evidence: JSON.parse(r.evidence) as MemoryEvidence[] } : {}),
  source: r.source === "owner" || r.source === "imported" ? r.source : "agent",
  ...opt("author_agent", r.author_agent),
  ...opt("hat", r.hat),
  ...opt("thread_id", r.thread_id),
  ...opt("run_id", r.run_id),
  tainted: r.tainted === 1,
  ...(r.pending ? { apart: true } : {}),
  pending: false,
  ...opt("forgotten_at", r.forgotten_at),
  created_at: r.created_at,
  updated_at: r.updated_at,
});

/** A revision as it was kept, one that waited for the owner's yes read as toMemory reads its row. */
const snapshotOf = (json: string): Memory => {
  const m = JSON.parse(json) as Memory;
  return { ...m, ...(m.pending ? { apart: true } : {}), pending: false };
};

/** What one agent in one thread may see: the owner's notes, the thread's project's and its own. */
export type MemoryView = { agent_id: string; project_id?: string | undefined };

/**
 * What one AutoDream pass tidies: an agent's own notebook in one place, or the notes its place shares (the project's,
 * or the global ones outside a project) that no one vouched for: agents' and v1's, never the owner's. A note about the
 * owner that never stands is left alone: merged, it would take a standing one out of every chat.
 */
export type Shelf = "notebook" | "shared";

const onShelf = (n: Memory | undefined, view: MemoryView, shelf: Shelf): n is Memory =>
  !!n &&
  !n.forgotten_at &&
  (shelf === "notebook"
    ? n.source === "agent" && n.scope === "agent" && n.agent_id === view.agent_id && n.project_id === view.project_id
    : (n.source === "agent" || n.source === "imported") &&
      (view.project_id
        ? n.scope === "project" && n.project_id === view.project_id
        : n.scope === "global" && mayStand(n)));

/** A note that may go into every chat without matching it: nothing but the owner's words was behind it. */
export const mayStand = (m: Memory): boolean => !m.tainted && !m.apart;

export const canSee = (v: MemoryView, m: Memory) =>
  m.scope === "global" ||
  (m.scope === "project" && !!v.project_id && m.project_id === v.project_id) ||
  (m.scope === "agent" && m.agent_id === v.agent_id && (!m.project_id || m.project_id === v.project_id));

const STOP = new Set(
  (
    "the and for are but not you all any can had her was one our out has have this that with what when where which " +
    "who will would there their they them then than from into about your just like also more some such only over " +
    "under upon onto ante bajo contra desde durante hacia hasta mediante segun tras " +
    "que los las del por con para una uno unos unas como pero sus esta este esto estos estas ese esa eso hay muy " +
    "sin sobre entre cuando donde quien cual todo toda todos todas tambien porque mas ya fue ser son era han hace " +
    "tengo tenes tiene tenemos vos yo mi mis tu tus le les lo al se si no es el la de en un y o a"
  ).split(" "),
);

/**
 * Turns free text into a safe FTS5 query: its distinctive words, each quoted (no operators get through), any of
 * them matching, longer words also by prefix (plural, gender).
 */
export function ftsQuery(text: string, max = 16): string | undefined {
  const words = [
    ...new Set(
      (
        text
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .match(/[\p{L}\p{N}]{3,}/gu) ?? []
      ).filter((w) => !STOP.has(w)),
    ),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, max);
  if (!words.length) return undefined;
  return words.map((w) => (w.length >= 5 ? `"${w}"*` : `"${w}"`)).join(" OR ");
}

/** Words every task and every owner note use; sharing them says nothing about the subject. */
const GENERIC = new Set(
  "owner owners dueno project projects proyecto proyectos user usuario agent agents agente task tasks tarea repo check revisar".split(
    " ",
  ),
);

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** How many distinctive words of `query` (same prefix rule as the search, generic words aside) `text` also has. */
export function sharedWords(text: string, query: string): number {
  const words = [...(ftsQuery(query, 40) ?? "").matchAll(/"([^"]+)"(\*)?/g)]
    .map((m) => ({ w: m[1] as string, prefix: !!m[2] }))
    .filter(({ w }) => !GENERIC.has(w));
  const have = plain(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return words.filter(({ w, prefix }) => have.some((h) => (prefix ? h.startsWith(w) : h === w))).length;
}

const SECRET_SHAPES = [
  /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\b(ghp|gho|ghs|github_pat|xox[abprs]|glpat|AKIA)[-_A-Za-z0-9]{12,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  // One unbroken run of mixed case and digits (keys, tokens); paths and slugs are broken by "/" and "-".
  /(?<![\w/-])(?=[A-Za-z0-9_+=]*\d)(?=[A-Za-z0-9_+=]*[a-z])(?=[A-Za-z0-9_+=]*[A-Z])[A-Za-z0-9_+=]{32,}(?![\w/-])/,
  // A credential label followed by a value that has a digit or symbol in it.
  /\b(password|passwd|contraseña|clave|pin|2fa|otp)\s*[:=]\s*(?=\S*[\d!@#$%^&*])\S{4,}/i,
];

/** A note must never hold a credential: memory goes into prompts. */
export const looksSecret = (text: string) => SECRET_SHAPES.some((re) => re.test(text));

/** Automatic extraction and chat recall avoid credential discussions even without a recognizable key shape. */
export const memorySensitive = (text: string) =>
  looksSecret(text) ||
  /\b(password|passwd|contrase[nñ]a|credential|credencial|api[ _-]?key|access[ _-]?token|secret|secreto|2fa|otp)\b/i.test(
    text,
  );

type Filters = {
  view?: MemoryView | undefined;
  scope?: MemoryScope | undefined;
  project_id?: string | undefined;
  agent_id?: string | undefined;
  exclude?: string[] | undefined;
  /** Only the notes that may go into every chat (mayStand). */
  standing?: true | undefined;
  /** The forgotten notes instead of the live ones (the owner's list, to bring one back). */
  forgotten?: boolean | undefined;
  /** Only notes from these sources. */
  sources?: Memory["source"][] | undefined;
};

/** The notes a view may see, narrowed by the given filters. */
function visibleWhere(f: Filters) {
  return (eb: ExpressionBuilder<Database, "memories">) => {
    const v = f.view;
    const conds = v
      ? [
          eb.or([
            eb("memories.scope", "=", "global"),
            eb.and([eb("memories.scope", "=", "project"), eb("memories.project_id", "=", v.project_id ?? "")]),
            eb.and([
              eb("memories.scope", "=", "agent"),
              eb("memories.agent_id", "=", v.agent_id),
              eb.or([eb("memories.project_id", "is", null), eb("memories.project_id", "=", v.project_id ?? "")]),
            ]),
          ]),
        ]
      : [];
    if (f.scope) conds.push(eb("memories.scope", "=", f.scope));
    if (f.project_id) conds.push(eb("memories.project_id", "=", f.project_id));
    if (f.agent_id) conds.push(eb("memories.agent_id", "=", f.agent_id));
    if (f.exclude?.length) conds.push(eb("memories.id", "not in", f.exclude));
    if (f.standing) conds.push(eb("memories.tainted", "=", 0), eb("memories.pending", "=", 0));
    if (f.sources) conds.push(eb("memories.source", "in", f.sources));
    conds.push(eb("memories.forgotten_at", f.forgotten ? "is not" : "is", null));
    return eb.and(conds);
  };
}

/** Cosine similarity of two vectors of the same length. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Merges rankings (by words, by meaning) into one: a note high in either list comes first (reciprocal rank fusion,
 * the usual k = 60).
 */
export function fuse(lists: Memory[][], limit: number): Memory[] {
  const score = new Map<string, { m: Memory; s: number }>();
  for (const list of lists)
    list.forEach((m, rank) => {
      const cur = score.get(m.id) ?? { m, s: 0 };
      cur.s += 1 / (60 + rank);
      score.set(m.id, cur);
    });
  return [...score.values()]
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.m);
}

/** A note's vector is stored as the raw float32 bytes. */
const toBlob = (v: Float32Array) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const fromBlob = (b: Uint8Array) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

/** Notes this close to a query (cosine) are related; below it a match is noise. */
const MIN_SIMILARITY = 0.35;
/** A related note stands this close to the best one… */
const NEAR_BEST = 0.1;
/** …and, among several notes, this far above the usual level of the rest. */
const ABOVE_TYPICAL = 0.05;

/**
 * The score a note needs to count, from all the scores (best first). Many engines rate unrelated text well above the
 * floor, so with a handful of notes every one of them would match: the cut also follows the best one and, with
 * enough notes to tell, the median.
 */
export function relatedCut(scores: number[]): number {
  const best = scores[0] ?? 0;
  const median = scores.length >= 5 ? (scores[Math.floor(scores.length / 2)] ?? 0) : 0;
  return Math.max(MIN_SIMILARITY, best - NEAR_BEST, median + ABOVE_TYPICAL);
}

/** How many notes one agent keeps before consolidation retires stale ones; also the index's line limit. */
export const NOTEBOOK_TARGET = 40;
/** One consolidation pass never forgets more than this share of an agent's notes (at least one). */
export const forgetAllowance = (notes: number) => Math.max(1, Math.floor(notes * 0.2));

/** The query for a note with this text in this place. */
const sameNote = (m: {
  scope: MemoryScope;
  project_id?: string | undefined;
  agent_id?: string | undefined;
  text: string;
}) =>
  qb
    .selectFrom("memories")
    .select("id")
    .where("scope", "=", m.scope)
    .where(raw<string>`ifnull(project_id, '')`, "=", m.project_id ?? "")
    .where(raw<string>`ifnull(agent_id, '')`, "=", m.agent_id ?? "")
    // Both sides through SQLite's own lower(): the same text matches whatever its accents.
    .where(raw<string>`lower(trim(text))`, "=", raw<string>`lower(trim(${m.text}))`);

export function memoriesRepo({ one, all, run, tx }: Sql) {
  const record = (m: Memory, reason: string) =>
    run(
      qb
        .insertInto("memory_versions")
        .values({ memory_id: m.id, revision: m.revision ?? 1, snapshot: JSON.stringify(m), reason, at: now() }),
    );
  const exclude = (m: Memory) => {
    run(
      qb
        .insertInto("memory_exclusions")
        .values({
          memory_id: m.id,
          scope: m.scope,
          project_id: m.project_id ?? null,
          agent_id: m.agent_id ?? null,
          text: m.text,
          thread_id: m.thread_id ?? null,
          run_id: m.run_id ?? null,
          evidence: JSON.stringify(m.evidence ?? []),
          created_at: now(),
        })
        .onConflict((oc) => oc.column("memory_id").doNothing()),
    );
    const sourceIds = (m.evidence ?? []).map((e) => e.message_id);
    if (m.run_id || sourceIds.length)
      run(
        qb
          .deleteFrom("memory_episodes")
          .where((eb) =>
            eb.or([
              ...(m.run_id ? [eb("run_id", "=", m.run_id)] : []),
              ...(sourceIds.length ? [eb("message_id", "in", sourceIds)] : []),
            ]),
          ),
      );
  };
  const repo = {
    get(id: string): Memory | undefined {
      const r = one(qb.selectFrom("memories").selectAll().where("id", "=", id));
      return r ? toMemory(r) : undefined;
    },
    /** The note with this text in this place (even forgotten), as `add` finds it. */
    find(m: { scope: MemoryScope; project_id?: string | undefined; agent_id?: string | undefined; text: string }) {
      const r = one(sameNote(m));
      return r ? repo.get(r.id) : undefined;
    },
    /** Every note not forgotten, oldest first. */
    live(limit: number): Memory[] {
      return all(
        qb.selectFrom("memories").selectAll().where("forgotten_at", "is", null).orderBy("created_at").limit(limit),
      ).map(toMemory);
    },
    /** Adds a note; the same text already in the same place (even forgotten) is returned instead of a copy. */
    add(m: {
      scope: MemoryScope;
      project_id?: string | undefined;
      agent_id?: string | undefined;
      text: string;
      source: Memory["source"];
      author_agent?: string | undefined;
      /** The hat its author had on. */
      hat?: string | undefined;
      thread_id?: string | undefined;
      run_id?: string | undefined;
      tainted?: boolean | undefined;
      apart?: boolean | undefined;
      kind?: Memory["kind"];
      evidence?: MemoryEvidence[];
    }): Memory {
      return tx(() => {
        const same = one(sameNote(m));
        if (same) return repo.get(same.id) as Memory;
        const id = newId("mem");
        const at = now();
        run(
          qb.insertInto("memories").values({
            id,
            scope: m.scope,
            project_id: m.project_id ?? null,
            agent_id: m.agent_id ?? null,
            text: m.text,
            kind: m.kind ?? null,
            evidence: m.evidence ? JSON.stringify(m.evidence) : null,
            source: m.source,
            author_agent: m.author_agent ?? null,
            hat: m.hat ?? null,
            thread_id: m.thread_id ?? null,
            run_id: m.run_id ?? null,
            tainted: m.tainted ? 1 : 0,
            pending: m.apart ? 1 : 0,
            created_at: at,
            updated_at: at,
          }),
        );
        const saved = repo.get(id) as Memory;
        record(saved, "created");
        return saved;
      });
    },
    edit(
      id: string,
      text: string,
      o: {
        tainted: boolean;
        apart?: boolean | undefined;
        expectedRevision?: number;
        reason?: string;
        evidence?: MemoryEvidence[];
        kind?: Memory["kind"];
        provenance?: { thread_id: string; run_id: string; author_agent: string };
        /** Who now vouches for the text: the owner, once they edit a note brought over from v1. */
        source?: Memory["source"];
      },
    ): Memory | undefined {
      return tx(() => {
        const previous = repo.get(id);
        if (!previous || previous.forgotten_at) return undefined;
        if (o.expectedRevision !== undefined && previous.revision !== o.expectedRevision) return undefined;
        if (!one(qb.selectFrom("memory_versions").select("n").where("memory_id", "=", id).limit(1)))
          record(previous, "baseline");
        // New words, new meaning: the note is indexed again.
        run(
          qb
            .updateTable("memories")
            .set({
              text,
              revision: (previous.revision ?? 1) + 1,
              ...(o.evidence ? { evidence: JSON.stringify(o.evidence) } : {}),
              ...(o.kind ? { kind: o.kind } : {}),
              ...(o.provenance ?? {}),
              ...(o.source ? { source: o.source } : {}),
              tainted: o.tainted ? 1 : 0,
              pending: o.apart ? 1 : 0,
              updated_at: now(),
              embedding: null,
              embedding_model: null,
            })
            .where("id", "=", id),
        );
        const saved = repo.get(id);
        if (saved) record(saved, o.reason ?? "edited");
        return saved;
      });
    },
    /**
     * Marks the owner's notes whose text is one APX v1 had, or starts with `prefix`, as brought over from v1. Notes
     * with a chat, run or author came from v2 and stay as they are. Returns how many changed.
     */
    markImported(texts: ReadonlySet<string>, prefix: string): number {
      const owners = () =>
        qb
          .updateTable("memories")
          .set({ source: "imported" })
          .where("source", "=", "owner")
          .where("thread_id", "is", null)
          .where("run_id", "is", null)
          .where("author_agent", "is", null);
      let changed = run(owners().where(raw<string>`substr(text, 1, ${prefix.length})`, "=", prefix));
      const list = [...texts];
      for (let i = 0; i < list.length; i += 400) changed += run(owners().where("text", "in", list.slice(i, i + 400)));
      return changed;
    },
    /** Out of every turn and search, but kept: the owner can bring it back (or delete it for good). */
    forget(id: string): boolean {
      return tx(() => {
        const note = repo.get(id);
        if (!note || note.forgotten_at) return false;
        if (!repo.history(id).length) record(note, "baseline");
        exclude(note);
        run(
          qb
            .updateTable("memories")
            .set({ forgotten_at: now(), revision: (note.revision ?? 1) + 1 })
            .where("id", "=", id),
        );
        record(repo.get(id) as Memory, "forgotten");
        return true;
      });
    },
    restore(id: string): Memory | undefined {
      return tx(() => {
        const note = repo.get(id);
        if (!note) return undefined;
        run(qb.deleteFrom("memory_exclusions").where("memory_id", "=", id));
        run(
          qb
            .updateTable("memories")
            .set({ forgotten_at: null, updated_at: now(), revision: (note.revision ?? 1) + 1 })
            .where("id", "=", id),
        );
        const saved = repo.get(id);
        if (saved) record(saved, "restored");
        return saved;
      });
    },
    remove(id: string): boolean {
      return tx(() => {
        const note = repo.get(id);
        if (note) {
          exclude(note);
          const hash = createHash("sha256").update(memoryKey(note.text)).digest("hex");
          run(
            qb
              .updateTable("memory_exclusions")
              .set({
                text: `sha256:${hash}`,
                evidence: JSON.stringify((note.evidence ?? []).map((e) => ({ message_id: e.message_id, quote: "" }))),
              })
              .where("memory_id", "=", id),
          );
        }
        run(qb.deleteFrom("memory_versions").where("memory_id", "=", id));
        run(
          qb
            .deleteFrom("idempotency")
            .where(raw<boolean>`json_valid(response) AND json_extract(response, '$.id') = ${id}`)
            .where("method", "like", "memory.%"),
        );
        return run(qb.deleteFrom("memories").where("id", "=", id)) > 0;
      });
    },
    history(id: string) {
      return all(
        qb.selectFrom("memory_versions").selectAll().where("memory_id", "=", id).orderBy("n", "desc").limit(100),
      ).map((row) => ({
        revision: row.revision,
        note: snapshotOf(row.snapshot),
        reason: row.reason,
        at: row.at,
      }));
    },
    exclusions(view: MemoryView) {
      return all(
        qb
          .selectFrom("memory_exclusions")
          .selectAll()
          .where((eb) =>
            eb.or([
              eb("scope", "=", "global"),
              eb.and([eb("scope", "=", "project"), eb("project_id", "=", view.project_id ?? "")]),
              eb.and([
                eb("scope", "=", "agent"),
                eb("agent_id", "=", view.agent_id),
                eb.or([eb("project_id", "is", null), eb("project_id", "=", view.project_id ?? "")]),
              ]),
            ]),
          ),
      );
    },
    /** What the owner asked to forget in this view, read once to check many texts against it. */
    excluder(view: MemoryView): (text: string, source?: { message_id?: string; run_id?: string }) => boolean {
      const rows = repo.exclusions(view).map((m) => {
        const evidence = JSON.parse(m.evidence ?? "[]") as MemoryEvidence[];
        const hashed = m.text.startsWith("sha256:");
        return {
          run_id: m.run_id,
          messages: new Set(evidence.map((e) => e.message_id)),
          hash: hashed ? m.text : undefined,
          texts: [...(hashed ? [] : [m.text]), ...evidence.map((e) => e.quote)].map(memoryText),
        };
      });
      return (text, source) => {
        if (!rows.length) return false;
        if (
          rows.some(
            (m) =>
              (source?.run_id !== undefined && source.run_id === m.run_id) ||
              (source?.message_id !== undefined && m.messages.has(source.message_id)),
          )
        )
          return true;
        const said = memoryText(text);
        const hash = rows.some((m) => m.hash)
          ? `sha256:${createHash("sha256").update(memoryKey(text)).digest("hex")}`
          : undefined;
        return rows.some((m) => (m.hash && m.hash === hash) || m.texts.some((t) => sameMemoryText(t, said)));
      };
    },
    excluded(view: MemoryView, text: string, source?: { message_id?: string; run_id?: string }): boolean {
      return repo.excluder(view)(text, source);
    },
    consolidate(refs: Array<{ id: string; revision: number }>, view: MemoryView, shelf: Shelf = "notebook"): boolean {
      return tx(() => {
        if (new Set(refs.map((r) => r.id)).size !== refs.length) return false;
        const notes = refs.map((r) => repo.get(r.id));
        if (notes.some((m, i) => !onShelf(m, view, shelf) || m.revision !== refs[i]?.revision)) return false;
        const ordered = (notes as Memory[]).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        const keep = ordered[0] as Memory;
        if (!ordered.every((m) => duplicateMemory(keep.text, m.text))) return false;
        const evidence = [
          ...new Map(ordered.flatMap((m) => m.evidence ?? []).map((e) => [e.message_id + e.quote, e])).values(),
        ];
        const saved = repo.edit(keep.id, keep.text, {
          tainted: ordered.some((m) => m.tainted),
          apart: ordered.some((m) => m.apart),
          expectedRevision: keep.revision ?? 1,
          evidence,
          reason: "dream",
        });
        if (!saved) return false;
        for (const m of ordered.slice(1)) {
          run(
            qb
              .updateTable("memories")
              .set({ forgotten_at: now(), revision: (m.revision ?? 1) + 1 })
              .where("id", "=", m.id),
          );
          record(repo.get(m.id) as Memory, `dream:${keep.id}:${saved.revision}`);
        }
        return true;
      });
    },
    /**
     * An agent's own note leaves its notebook (superseded by `by`, or stale) without the owner's exclusion: the owner
     * can still bring it back, and its source chat stays readable.
     */
    retire(
      ref: { id: string; revision: number; by?: string | undefined; by_revision?: number | undefined },
      view: MemoryView,
      reviewed = false,
      shelf: Shelf = "notebook",
    ): boolean {
      return tx(() => {
        const m = repo.get(ref.id);
        const by = ref.by ? repo.get(ref.by) : undefined;
        const own = (n: Memory | undefined) => onShelf(n, view, shelf);
        if (!reviewed || !own(m) || m?.revision !== ref.revision || ref.by === ref.id) return false;
        // A correction supersedes only what was written before it.
        if (
          ref.by &&
          (!own(by) ||
            by?.tainted ||
            by?.revision !== ref.by_revision ||
            (by as Memory).created_at <= (m as Memory).created_at)
        )
          return false;
        const note = m as Memory;
        if (!repo.history(note.id).length) record(note, "baseline");
        run(
          qb
            .updateTable("memories")
            .set({ forgotten_at: now(), revision: (note.revision ?? 1) + 1 })
            .where("id", "=", note.id),
        );
        record(repo.get(note.id) as Memory, ref.by ? `superseded:${ref.by}` : "stale");
        return true;
      });
    },
    /**
     * Notes background capture saved and nobody changed since: evidence-backed facts (never procedures), still at
     * their first revision. The owner's, imported and `remember` notes carry no evidence.
     */
    untouchedCaptures(): Memory[] {
      return all(
        qb
          .selectFrom("memories")
          .selectAll()
          .where("source", "=", "agent")
          .where("scope", "=", "agent")
          .where("forgotten_at", "is", null)
          .where("revision", "=", 1)
          .where("kind", "in", ["user", "feedback", "project", "reference"])
          .where(raw<boolean>`json_valid(evidence) AND json_array_length(evidence) > 0`)
          .orderBy("n"),
      )
        .map(toMemory)
        .filter((m) => repo.history(m.id).every((v) => v.reason === "created"));
    },
    /** Takes an untouched captured note out like `retire` does: no exclusion, restorable from the forgotten list. */
    retireCapture(ref: { id: string; revision: number }, reason: string): boolean {
      return tx(() => {
        const note = repo.get(ref.id);
        if (!note || note.forgotten_at || note.revision !== ref.revision || !note.evidence?.length) return false;
        if (!repo.history(note.id).length) record(note, "baseline");
        run(
          qb
            .updateTable("memories")
            .set({ forgotten_at: now(), revision: (note.revision ?? 1) + 1 })
            .where("id", "=", note.id),
        );
        record(repo.get(note.id) as Memory, reason);
        return true;
      });
    },
    /** Rewrites relative days in an agent's own note as the dates they meant (`day`: the note's own day). */
    redate(
      ref: { id: string; revision: number },
      view: MemoryView,
      day: string,
      shelf: Shelf = "notebook",
    ): Memory | undefined {
      const m = repo.get(ref.id);
      // A procedure's dates and quoted steps are a record of what ran; a v1 note's "today" was v1's day, unknown here.
      if (!onShelf(m, view, shelf) || m.kind === "procedure" || m.source === "imported") return undefined;
      const text = absoluteDates(m.text, day);
      if (text === m.text) return undefined;
      return repo.edit(m.id, text, {
        tainted: m.tainted,
        apart: m.apart,
        expectedRevision: ref.revision,
        reason: "dream:dates",
      });
    },
    undo(id: string, revision: number): Memory | undefined {
      return tx(() => {
        const current = repo.get(id);
        const previous = repo.history(id).find((v) => v.revision === revision)?.note;
        if (!current || !previous || current.forgotten_at) return undefined;
        const retired = all(
          qb.selectFrom("memory_versions").select("memory_id").where("reason", "=", `dream:${id}:${current.revision}`),
        );
        const saved = repo.edit(id, previous.text, {
          tainted: previous.tainted,
          apart: previous.apart,
          source: previous.source,
          evidence: previous.evidence ?? [],
          ...(previous.kind ? { kind: previous.kind } : {}),
          reason: "undo",
        });
        for (const row of retired)
          if (!one(qb.selectFrom("memory_exclusions").select("memory_id").where("memory_id", "=", row.memory_id)))
            repo.restore(row.memory_id);
        return saved;
      });
    },
    /** An agent's own notes, when the agent is deleted for good. */
    removeAgentNotes(agentId: string): number {
      return tx(() => {
        const notes = all(
          qb.selectFrom("memories").select("id").where("scope", "=", "agent").where("agent_id", "=", agentId),
        );
        for (const note of notes) repo.remove(note.id);
        run(qb.deleteFrom("memory_episodes").where("agent_id", "=", agentId));
        return notes.length;
      });
    },
    setEmbedding(id: string, vector: Float32Array, model: string): void {
      run(
        qb
          .updateTable("memories")
          .set({ embedding: toBlob(vector), embedding_model: model })
          .where("id", "=", id),
      );
    },
    /** Notes not indexed with this engine and model yet (new, edited, or indexed by another engine). */
    unindexed(model: string, limit: number): Array<{ id: string; text: string }> {
      return all(
        qb
          .selectFrom("memories")
          .select(["id", "text"])
          .where((eb) => eb.or([eb("embedding_model", "is", null), eb("embedding_model", "!=", model)]))
          .where("forgotten_at", "is", null)
          .limit(limit),
      );
    },
    counts(model: string | undefined): { indexed: number; total: number } {
      const total = one(qb.selectFrom("memories").select((eb) => eb.fn.countAll<number>().as("n")))?.n ?? 0;
      const indexed = model
        ? (one(
            qb
              .selectFrom("memories")
              .select((eb) => eb.fn.countAll<number>().as("n"))
              .where("embedding_model", "=", model),
          )?.n ?? 0)
        : 0;
      return { indexed: Number(indexed), total: Number(total) };
    },
    /** The visible notes closest in meaning to `vector`, among those indexed with `model`. */
    nearest(o: Filters & { vector: Float32Array; model: string; limit: number }): Memory[] {
      const rows = all(
        qb
          .selectFrom("memories")
          .selectAll()
          .where(visibleWhere(o))
          .where("embedding_model", "=", o.model)
          .where("embedding", "is not", null),
      );
      const scored = rows
        .map((r) => ({ r, s: cosine(o.vector, fromBlob(r.embedding as Uint8Array)) }))
        .sort((a, b) => b.s - a.s);
      const cut = relatedCut(scored.map((x) => x.s));
      return scored
        .filter((x) => x.s >= cut)
        .slice(0, o.limit)
        .map((x) => toMemory(x.r));
    },
    /** Newest first, or with `query` the best full-text matches first. */
    list(o: Filters & { query?: string | undefined; limit: number }): Memory[] {
      const match = o.query ? ftsQuery(o.query) : undefined;
      if (o.query && !match) return [];
      const rows = match
        ? all(
            qb
              .selectFrom("memories_fts")
              .innerJoin("memories", "memories.n", "memories_fts.rowid")
              .selectAll("memories")
              .where(raw<boolean>`memories_fts MATCH ${match}`)
              .where(visibleWhere(o))
              .orderBy(raw`bm25(memories_fts)`)
              .orderBy("updated_at", "desc")
              .limit(o.limit),
          )
        : all(
            qb.selectFrom("memories").selectAll().where(visibleWhere(o)).orderBy("updated_at", "desc").limit(o.limit),
          );
      return rows.map(toMemory);
    },
  };
  return repo;
}

export type Memories = ReturnType<typeof memoriesRepo>;

/** An agent's own live notebook in one place: what it wrote itself, newest first. */
const ownNotes = (memories: Memories, view: MemoryView, limit = 1000) =>
  memories
    .list({ view, scope: "agent", agent_id: view.agent_id, limit })
    .filter((m) => m.project_id === view.project_id && m.source === "agent");

/** The live notes on one shelf of this view, newest first. */
export const shelfNotes = (memories: Memories, view: MemoryView, shelf: Shelf, limit = 1000) =>
  shelf === "notebook"
    ? ownNotes(memories, view, limit)
    : memories
        .list({
          view,
          scope: view.project_id ? "project" : "global",
          sources: ["agent", "imported"],
          limit,
        })
        .filter((m) => onShelf(m, view, shelf));
