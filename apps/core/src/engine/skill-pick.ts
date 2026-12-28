// Picks a turn's skills by meaning with the embedding engine. Each skill's vector and floor are kept in memory per
// engine and description; a skill added or edited is embedded on the next turn. A slow or missing engine never holds a
// turn: it goes on without picked skills (the catalog in the system prompt is always there).
import type { Part } from "@apx/protocol";
import { parseFrontmatter } from "../apc/frontmatter.ts";
import { memoryPlain } from "../domain/memory-content.ts";
import { memorySettings } from "../domain/memory-settings.ts";
import type { LogEntry } from "../domain/model-log.ts";
import { ownerOrigin, type RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import type { Services } from "../services/registry.ts";
import { BASELINE, choose, cosine, type Floor, floorOf, PICK, relevance, skillsBlock } from "../skills/picker.ts";
import { readSkillFile, type Skill } from "../skills/skills.ts";

/** How long a turn waits for the vectors it needs; past this it goes on and they keep coming in the background. */
const WAIT_MS = 4000;
const BATCH = 32;

export type SkillPick = {
  /** For the turn's input; empty when nothing matched well enough. */
  block: string;
  /** For the chat: what was weighed and what went in. */
  part: Extract<Part, { type: "skills" }>;
};

type Known = { vector: Float32Array; floor: Floor };
type PickContext = { run: RunRecord; last: LogEntry | undefined; from: number };

const continuation = (text: string) =>
  text.length <= 100 &&
  /^(?:(?:y en|and in) \p{L}+|(?:lo mismo|hacelo tambien|hace lo mismo|same|do the same|same thing) (?:en|con|para|in|with|for) [\p{L}\d]+(?: [\p{L}\d]+){0,3})$/u.test(
    memoryPlain(text),
  );

// Carry a name, never past text. A continuation cannot seed another one.
function previousPick(store: Store, ctx: PickContext, text: string) {
  const { run, last, from } = ctx;
  if (!ownerOrigin(run.input?.origin) || !continuation(text) || !last?.run_id || last.seq < from) return;
  const previous = store.runs.get(last.run_id);
  if (
    !previous ||
    previous.thread_id !== run.thread_id ||
    previous.agent_id !== run.agent_id ||
    previous.state !== "completed" ||
    !ownerOrigin(previous.input?.origin) ||
    continuation(previous.input?.text ?? "")
  )
    return;
  const part = store.messages
    .ofRun(run.thread_id, previous.id)
    .flatMap((m) => m.parts)
    .find((p) => p.type === "skills");
  if (!part) return;
  const names = [...part.loaded, ...(part.strong ?? []), ...part.hinted];
  return names.length === 1 ? names[0] : undefined;
}

const descOf = (s: Skill) => s.description.slice(0, PICK.descriptionCap);
const keyOf = (s: Skill) => `${s.name}\n${descOf(s)}`;

/** The skill the owner named with "/name": its body goes in whole; the chat shows it loaded, with no engine. */
export function askedPick(skill: Skill): SkillPick | undefined {
  try {
    const body = parseFrontmatter(readSkillFile(skill)).body;
    return {
      block: skillsBlock([{ name: skill.name, body }], []),
      part: { type: "skills", engine: "", loaded: [skill.name], strong: [], hinted: [], scored: [] },
    };
  } catch {
    return undefined;
  }
}

export function createSkillPicker(deps: { store: Store; services: Services; log: Log }) {
  const { services, log } = deps;
  /** Per engine: the baseline prompts' vectors and each skill's (by name and description). */
  const spaces = new Map<string, { corpus: Float32Array[]; skills: Map<string, Known> }>();
  let filling: Promise<void> | undefined;

  const on = () => memorySettings(deps.store).skill_picker && services.embeddingModel() !== undefined;

  async function embedAll(texts: string[]): Promise<{ vectors: Float32Array[]; model: string }> {
    const vectors: Float32Array[] = [];
    let model = "";
    for (let i = 0; i < texts.length; i += BATCH) {
      const out = await services.embed(texts.slice(i, i + BATCH), AbortSignal.timeout(120_000));
      // Another engine answered halfway: vectors from two engines are never compared.
      if (model && out.model !== model) throw new Error("the embedding engine changed while indexing skills");
      model = out.model;
      vectors.push(...out.vectors);
    }
    return { vectors, model };
  }

  async function fill(skills: Skill[]): Promise<void> {
    const model = services.embeddingModel();
    if (!model) return;
    const space = spaces.get(model);
    const missing = skills.filter((s) => descOf(s).trim() && !space?.skills.has(keyOf(s)));
    if (space && !missing.length) return;
    const { vectors, model: used } = await embedAll([...(space ? [] : BASELINE), ...missing.map(descOf)]);
    // Another engine answered (the chosen one is down): nothing is kept, the next turn tries again.
    if (used !== model) return;
    const target = space ?? { corpus: vectors.slice(0, BASELINE.length), skills: new Map<string, Known>() };
    const own = space ? vectors : vectors.slice(BASELINE.length);
    missing.forEach((s, i) => {
      const v = own[i];
      if (v) target.skills.set(keyOf(s), { vector: v, floor: floorOf(v, target.corpus) });
    });
    spaces.set(model, target);
  }

  /** Vectors for these skills, shared by turns that arrive while they are being computed. */
  function ready(skills: Skill[]): Promise<void> {
    filling ??= fill(skills)
      .catch((err) => log.warn({ err: errorMessage(err, 200) }, "skills could not be indexed by meaning"))
      .finally(() => {
        filling = undefined;
      });
    return filling;
  }

  return {
    /** Indexes in the background (at start, so the first message does not wait). */
    warm(skills: Skill[]): void {
      if (on()) void ready(skills);
    },
    /** The skills this message calls for, or nothing (off, no engine, too short, or the engine too slow). */
    async pick(text: string, skills: Skill[], ctx?: PickContext): Promise<SkillPick | undefined> {
      const prompt = text.trim();
      if (!on() || prompt.length < PICK.minPrompt || !skills.length) return undefined;
      try {
        const deadline = AbortSignal.timeout(WAIT_MS);
        const timeout = new Promise<void>((resolve) => deadline.addEventListener("abort", () => resolve()));
        await Promise.race([ready(skills), timeout]);
        const input = prompt.slice(0, 2000);
        const { vectors, model } = await services.embed([input], deadline);
        const query = vectors[0];
        const space = spaces.get(model);
        if (!query || !space) return undefined;
        const scored = skills
          .flatMap((s) => {
            const k = space.skills.get(keyOf(s));
            if (!k) return [];
            const sim = cosine(query, k.vector);
            return [{ name: s.name, sim, rel: relevance(sim, k.floor) }];
          })
          .sort((a, b) => b.rel - a.rel);
        if (!scored.length) return undefined;
        const byName = new Map(skills.map((s) => [s.name, s]));
        const { strong, hinted } = choose(scored, input, byName);
        const prior = ctx && !strong.length && !hinted.length ? previousPick(deps.store, ctx, prompt) : undefined;
        const continued = !!prior && scored.some((s) => s.name === prior);
        if (continued && prior) hinted.push(prior);
        // A word-supported or carried match may rank below the cutoff. Keep its actual score visible.
        const picks = [...strong, ...hinted];
        const trace = scored.slice(0, PICK.keep);
        for (const name of picks) {
          if (trace.some((s) => s.name === name)) continue;
          const match = scored.find((s) => s.name === name);
          const index = trace.findLastIndex((s) => !picks.includes(s.name));
          if (match && index >= 0) trace[index] = match;
        }
        const named = picks.flatMap((name) => {
          const s = byName.get(name);
          return s ? [{ name, description: s.description, strong: strong.includes(name) }] : [];
        });
        return {
          block: skillsBlock([], named, continued),
          part: {
            type: "skills",
            engine: model,
            loaded: [],
            strong,
            hinted,
            scored: trace.map((s) => ({ name: s.name, sim: Math.round(s.sim * 1000) / 1000 })),
          },
        };
      } catch (err) {
        log.warn({ err: errorMessage(err, 200) }, "skills by meaning skipped this turn");
        return undefined;
      }
    },
  };
}

export type SkillPicker = ReturnType<typeof createSkillPicker>;
