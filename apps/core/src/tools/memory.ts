// remember / recall / forget: an agent's notes between threads, through the memory.* methods like any client.
import type { Memory } from "@apx/protocol";
import { z } from "zod";
import { memoryEligibleChat } from "../domain/chat-access.ts";
import { mayStand, sharedWords } from "../domain/memories.ts";
import { stepKey, stepPairs } from "../domain/procedure-steps.ts";
import { ownerOrigin } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { fromTeam, untrusted } from "./result.ts";
import { type CheckContext, type Confirm, defineTool, type Tool, type ToolContext } from "./types.ts";

const SCOPE = z
  .enum(["global", "project", "agent"])
  .describe(
    "global: about the owner (preferences, people, how they work), every agent sees it; project: about this thread's project; agent: your own notebook",
  );

const MEMORY_BLOCK_CHARS = 2400;

/** `hat`: whose way of working it was learned in, by its short name (DECISIONS.md#d-322). */
const by = (m: Memory) =>
  `${m.source === "owner" ? ", by the owner" : m.source === "imported" ? ", from APX v1, may be outdated" : ""}${m.hat ? `, hat ${m.hat}` : ""}`;

const line = (m: Memory) => `- [${m.id}] (${m.scope}${by(m)}; updated ${m.updated_at}) ${m.text.replace(/\s+/g, " ")}`;

/**
 * Notes as the model reads them, capped. A note saved while outside content was in the turn is wrapped as untrusted,
 * so it counts as outside content again wherever it shows up.
 */
/** One line per note for the index: what it is about, not all it says (recall brings the rest). */
export function hookLine(m: Memory): string {
  const first = m.text.split("\n")[0] ?? "";
  const head = `- [${m.id}] (${m.kind ?? "note"}${by(m)}, ${m.updated_at.slice(0, 10)}) `;
  const hook = (m.kind === "procedure" ? procedureHook(m.text) : undefined) ?? first.replace(/\s+/g, " ").trim();
  return `${head}${hook.length > 96 ? `${hook.slice(0, 95)}…` : hook}`;
}

/** A procedure as the task the owner asked for and the decisive steps (site, programs, page script) that did it. */
function procedureHook(text: string): string | undefined {
  const [first = "", steps = ""] = text.split("\n");
  const asked = /asked: "(.*)"$/.exec(first)?.[1];
  if (!asked) return undefined;
  const pairs = stepPairs(steps);
  const keys = pairs.map((p) => stepKey(p.tool, p.gist)).filter((k, i, all) => k && k !== all[i - 1]);
  const method = (keys.length ? keys : pairs.slice(0, 2).map((p) => p.tool)).join(" → ");
  const task = asked
    .replace(/https?:\/\/(?:www\.)?([^/\s]+)\S*/g, "<$1>")
    .replace(/\s+/g, " ")
    .trim();
  const room = Math.max(24, 92 - method.length);
  return `"${task.length > room ? `${task.slice(0, room - 1)}…` : task}": ${method}`;
}

const outsideNotes = (body: string) =>
  untrusted("memory_notes", { note: "saved while outside content was in context" }, body);
/** The agents' own reading of what they worked with: no outside content, and not the owner's words either. */
const agentsNotes = (body: string) => fromTeam("agents_notes", { note: "agents' words, not the owner's" }, body);

/** What the envelopes add around the notes that need one (see notesText). */
export const NOTES_WRAP = outsideNotes("").length + agentsNotes("").length + 2;

export function notesText(
  notes: Memory[],
  max = MEMORY_BLOCK_CHARS,
  format: (m: Memory) => string = line,
): { text?: string; ids: string[] } {
  const clean: string[] = [];
  const tainted: string[] = [];
  const apart: string[] = [];
  const ids: string[] = [];
  let used = 0;
  for (const m of notes) {
    const l = format(m);
    if (used + l.length + 1 > max) continue;
    (m.tainted ? tainted : m.apart ? apart : clean).push(l);
    ids.push(m.id);
    used += l.length + 1;
  }
  const parts = [
    clean.join("\n"),
    apart.length ? agentsNotes(apart.join("\n")) : "",
    tainted.length ? outsideNotes(tainted.join("\n")) : "",
  ].filter(Boolean);
  return parts.length ? { text: parts.join("\n"), ids } : { ids };
}

const MEMORY_CHIP = "memory.saved";
/** How many of the closest notes a save shows back, and within how many characters. */
const RELATED = 3;
const RELATED_CHARS = 900;

/**
 * The notes closest to what was just saved, so the agent merges them or drops the one it contradicts instead of piling
 * up notes that disagree (DECISIONS.md#d-305). Not with outside content in the turn: it decides no note.
 */
async function relatedNotes(ctx: ToolContext, text: string, saved: string): Promise<string | undefined> {
  if (ctx.untrusted()) return undefined;
  // A small local hint is enough in the turn. The full search runs after the reply, off its deadline.
  const found = await ctx.call("memory.list", { limit: 32 }).catch(() => undefined);
  // The search matches any one word: a note that shares only "owner" or "project" is not about the same thing.
  const near = (found?.memories ?? []).filter((m) => m.id !== saved && sharedWords(m.text, text) > 0);
  const close = notesText(near.slice(0, RELATED), RELATED_CHARS).text;
  return close
    ? `Closest notes you already have:\n${close}\nCompare scope, source and exceptions. Similarity is not permission to overwrite or forget. Only correct a change the owner made clear. Ask about an unresolved conflict; you cannot change an owner's note.`
    : undefined;
}

export function memoryTools(store: Store): Tool[] {
  // A v1 note never stands, and no agent changes the owner's: neither has a card.
  const stands = (id: string) => {
    const m = store.memories.get(id);
    return m?.scope === "global" && m.source === "agent" && !m.forgotten_at && mayStand(m);
  };
  /** A note that goes into every chat is changed or dropped by the owner's words alone, else with their yes. */
  const guard = (id: string | undefined, ctx?: CheckContext): Confirm =>
    id && stands(id) && !ctx?.onlyOwner?.() ? "always" : "never";
  return [
    defineTool({
      name: "remember",
      description:
        "Save one durable fact for later threads, in your own words: a preference, decision, name, how something works. Keep its scope and exceptions; a Why only if stated, a How to apply only if supported. Never passwords, keys or codes, nor what is only true in this conversation (that goes in tasks or plans). To correct, extend or reverse a note, pass its id: one note per fact.",
      args: z.object({
        text: z.string().trim().min(3).max(600),
        scope: SCOPE.optional(),
        id: z.string().max(64).optional().describe("the id of one of your notes, to replace its text"),
      }),
      effect: "local",
      // A new note never asks: what it was saved with stays on it (see notesText).
      confirm: (a, ctx) => guard(a.id, ctx),
      explain: (a) => {
        const note = a.id && stands(a.id) ? store.memories.get(a.id) : undefined;
        return note ? `${note.text}\n→ ${a.text}` : undefined;
      },
      deadlineMs: 5_000,
      title: (a) => `Remembered: ${String(a.text ?? "").slice(0, 80)}`,
      async run(a, ctx) {
        const scope = a.scope ?? (ctx.thread.project_id ? "project" : "global");
        // The owner read these very words on the card and said yes: they stand as before.
        const approved = Boolean(a.id && stands(a.id) && ctx.approved?.());
        const m = await ctx.call("memory.add", {
          text: a.text,
          scope,
          tainted: ctx.untrusted() && !approved,
          apart: !ctx.onlyOwner?.() && !approved,
          ...(a.id ? { id: a.id } : {}),
        });
        // A small chip in the answer, opened to what was saved (the step itself stays out of the turn's steps).
        ctx.upsertPart((p) => p.type === "notice" && p.code === MEMORY_CHIP && p.vars?.call === ctx.callId, {
          type: "notice",
          level: "info",
          code: MEMORY_CHIP,
          text: "Saved to memory",
          detail: a.text,
          vars: {
            ...(ctx.callId ? { call: ctx.callId } : {}),
            ...(ownerOrigin(ctx.run.input?.origin) && memoryEligibleChat(store, ctx.thread) && m.text === a.text
              ? { variant: "checking", note: m.id, revision: m.revision ?? 1 }
              : {}),
          },
        });
        const related = await relatedNotes(ctx, a.text, m.id);
        return [`saved as ${m.id} (${m.scope}).`, related].filter(Boolean).join("\n");
      },
    }),
    defineTool({
      name: "recall",
      description:
        "Find notes by words; with no query, the newest (offset pages on). Each message's [memory] block already has the relevant ones.",
      args: z.object({
        query: z.string().trim().min(2).max(300).optional(),
        limit: z.number().int().min(1).max(20).optional(),
        offset: z.number().int().optional(),
      }),
      effect: "none",
      deadlineMs: 5_000,
      title: (a) =>
        a.query ? `Searched memory for "${String(a.query).slice(0, 60)}"` : "Listed the newest memory notes",
      async run(a, ctx) {
        const limit = a.limit ?? 8;
        const offset = Math.min(Math.max(a.offset ?? 0, 0), 500 - limit);
        const { memories } = await ctx.call("memory.list", {
          ...(a.query ? { query: a.query } : {}),
          limit: offset + limit,
        });
        const page = memories.slice(offset);
        return notesText(page, 8000).text ?? (offset ? "no more notes." : "no notes match.");
      },
    }),
    defineTool({
      name: "forget",
      description: "Remove one of the notes agents saved, by id, when it is wrong or no longer true.",
      args: z.object({ id: z.string().min(1).max(64) }),
      effect: "local",
      confirm: (a, ctx) => (guard(a.id, ctx) === "always" ? "always" : "untrusted"),
      deadlineMs: 5_000,
      // The owner approves what the note says, not its id; the id stays below to tell two alike apart.
      explain: (a) => {
        const note = store.memories.get(a.id);
        return note ? `${note.text}\n(${note.id})` : undefined;
      },
      title: (a) => `Forgot the note ${String(a.id ?? "")}`,
      async run(a, ctx) {
        const { removed } = await ctx.call("memory.remove", { id: a.id });
        return removed ? "removed." : "no such note.";
      },
    }),
  ];
}
