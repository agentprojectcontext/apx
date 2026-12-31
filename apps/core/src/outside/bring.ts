// An outside session as a chat of APX: the engine itself, in the session's folder, on the session's own conversation.
// What is said in the other program comes into the chat too, each time it is looked at.
import fs from "node:fs";
import path from "node:path";
import type { Thread } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { badRequest, notFound } from "../errors.ts";
import { isInside } from "../paths.ts";
import type { Outside, OutsideTurn } from "./index.ts";

/** What is copied into the chat so its reader sees where it stands (the engine has it all already). */
const SHOWN_TURNS = 40;
const TURN_CHARS = 8000;
/** How far back a session is looked for by its id. */
const SCAN = 1000;

/** The registered project whose folder holds `dir` (the deepest one), if any. */
function projectOf(store: Store, dir: string): string | undefined {
  let best: { id: string; len: number } | undefined;
  for (const p of store.projects.list()) {
    if (!p.path) continue;
    const root = path.resolve(p.path);
    if (path.isAbsolute(dir) && isInside(root, dir) && root.length > (best?.len ?? -1))
      best = { id: p.id, len: root.length };
  }
  return best?.id;
}

function add(store: Store, thread: Thread, engine: string, turns: OutsideTurn[]): void {
  for (const turn of turns)
    store.messages.add({
      thread_id: thread.id,
      author: turn.role === "user" ? { kind: "user" } : { kind: "agent", id: thread.agent_ids[0] ?? "" },
      parts: [{ type: "text", text: turn.text.slice(0, TURN_CHARS) }],
      ...(turn.role === "assistant" ? { model: engine } : {}),
      ...(turn.at ? { at: turn.at } : {}),
    });
}

/** The chat a session already has here: one APX opened, delegated or brought in before. */
export function chatOf(store: Store, engine: string, id: string): Thread | undefined {
  const known = store.harnessSessions.threadOf(engine, id);
  return known ? store.threads.get(known) : undefined;
}

/** Brings a session in; again, the chat it already has. */
export async function bringSession(store: Store, outside: Outside, engine: string, id: string): Promise<Thread> {
  const already = chatOf(store, engine, id);
  if (already) return already;
  const program = outside.program(engine);
  const s = (await program?.list(SCAN))?.find((x) => x.id === id);
  if (!program || !s) throw notFound(`${engine} session ${id}`);
  if (!fs.existsSync(s.cwd)) throw badRequest(`the session's folder ${s.cwd} is not on this machine anymore`);
  const agent = store.agents.list().find((a) => a.kind === "secretary") ?? store.agents.list()[0];
  if (!agent) throw notFound("an agent to own the session");
  const turns = await program.turns(s, SHOWN_TURNS);
  return store.tx(() => {
    // Asked twice at once: the first one made it.
    const made = chatOf(store, engine, id);
    if (made) return made;
    const t = store.threads.create({
      kind: "code",
      title: s.title,
      agent_ids: [agent.id],
      project_id: projectOf(store, s.cwd),
      cwd: s.cwd,
      write: "ask",
      engine,
    });
    store.threads.mergeContext(t.id, { model_choice: { model: engine, router: false }, brought: true });
    store.harnessSessions.set(t.id, engine, id);
    add(store, t, engine, turns);
    return store.threads.patch(t.id, { preview: (turns.at(-1)?.text ?? "").slice(0, 140) });
  });
}

/** What was said after `last`: by its time, or, from a program that keeps none, after the words the chat ends with. */
function newTurns(turns: OutsideTurn[], last: { at: string; text: string }): OutsideTurn[] {
  if (turns.some((t) => t.at)) return turns.filter((t) => t.at && Date.parse(t.at) > Date.parse(last.at));
  const at = turns.findLastIndex((t) => t.text.slice(0, TURN_CHARS).trim() === last.text.trim());
  return at < 0 ? [] : turns.slice(at + 1);
}

/** Adds to an engine session's chat what was said since in its own program, and says which one has it open now. */
export async function refreshSession(
  store: Store,
  outside: Outside,
  id: string,
): Promise<{ added: number; open?: string }> {
  const thread = store.threads.get(id);
  if (!thread) throw notFound(`thread ${id}`);
  const engine = thread.engine;
  const program = engine ? outside.program(engine) : undefined;
  const session = engine ? store.harnessSessions.get(id, engine) : undefined;
  if (!engine || !program || !session || !thread.cwd) return { added: 0 };
  const still = () => !store.threads.busy([id]) && !store.threads.get(id)?.archived;
  const open = (await program.open?.(session))?.app;
  const said = open ? { open } : {};
  if (!still()) return { added: 0, ...said };
  const ran = store.harnessSessions.updatedAt(id, engine) ?? "";
  const touched = program.touched?.(session);
  const seen = store.messages.list(id, 1).at(-1)?.created_at ?? "";
  if (touched !== undefined && touched <= Math.max(Date.parse(ran) || 0, Date.parse(seen) || 0))
    return { added: 0, ...said };
  const turns = await program.turns(
    { id: session, title: thread.title, cwd: thread.cwd, updated_at: thread.updated_at },
    SHOWN_TURNS,
  );
  return store.tx(() => {
    if (!still()) return { added: 0, ...said };
    const last = store.messages.list(id, 1).at(-1);
    const text = (last?.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    const at = [ran, last?.created_at ?? ""].reduce((a, b) => (b > a ? b : a));
    const fresh = newTurns(turns, { at, text });
    if (!fresh.length) return { added: 0, ...said };
    add(store, thread, engine, fresh);
    store.threads.patch(id, { preview: (fresh.at(-1)?.text ?? "").slice(0, 140) });
    return { added: fresh.length, ...said };
  });
}
