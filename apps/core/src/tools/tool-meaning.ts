// tool_search ranks by meaning as well as by words, with the owner's embedding engine: a query in any language the
// engine knows finds a tool described in English. Vectors are kept in memory per engine and description; a slow or
// missing engine never holds the search, which goes on by words alone. See DECISIONS.md#d-306
import { createHash } from "node:crypto";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import { cosine } from "../skills/picker.ts";
import type { Tool } from "./types.ts";

/** How long a search waits for the query's vector (and tools' still being embedded) before ranking by words. */
const QUERY_MS = 1500;
const BATCH = 32;
/** A tool this far below the closest one in meaning is not offered by meaning alone. */
const NEAR_BEST = 0.15;
const FUSE_K = 5;
const WORDS_WEIGHT = 0.5;

/** The embedding engine as the search needs it: the registry's `embed` and `embeddingModel`. */
export type Embedder = {
  embeddingModel(): string | undefined;
  embed(texts: string[], signal: AbortSignal): Promise<{ vectors: Float32Array[]; model: string }>;
};

export type ToolMeaning = {
  /** Tools closest in meaning to the query, best first; undefined when there is no engine or it did not answer. */
  closest(tools: Tool[], query: string): Promise<Tool[] | undefined>;
};

const textOf = (t: Tool) => `${t.name.replace(/_/g, " ")}: ${t.description}`.slice(0, 1000);
const keyOf = (t: Tool) => createHash("sha256").update(textOf(t)).digest("base64url");

export function toolMeaning(embedder: Embedder, log?: Log): ToolMeaning {
  let space: { model: string; vectors: Map<string, Float32Array> } | undefined;
  let filling: Promise<void> | undefined;

  async function fill(model: string, tools: Tool[]): Promise<void> {
    for (let i = 0; i < tools.length; i += BATCH) {
      const part = tools.slice(i, i + BATCH);
      const out = await embedder.embed(part.map(textOf), AbortSignal.timeout(60_000));
      // Another engine answered (the chosen one is down): vectors from two engines are never compared.
      if (out.model !== model) return;
      if (space?.model !== model) space = { model, vectors: new Map() };
      const kept = space.vectors;
      part.forEach((t, j) => {
        const v = out.vectors[j];
        if (v) kept.set(keyOf(t), v);
      });
    }
  }

  /** Vectors for these tools, shared by searches that arrive while they are being computed. */
  function ready(model: string, tools: Tool[]): Promise<void> {
    const missing = tools.filter((t) => space?.model !== model || !space.vectors.has(keyOf(t)));
    if (!missing.length) return Promise.resolve();
    filling ??= fill(model, missing)
      .catch((err) => log?.warn({ err: errorMessage(err, 200) }, "tools could not be indexed by meaning"))
      .finally(() => {
        filling = undefined;
      });
    return filling;
  }

  return {
    async closest(tools, query) {
      const model = embedder.embeddingModel();
      if (!model || !tools.length || !query.trim()) return undefined;
      try {
        const deadline = AbortSignal.timeout(QUERY_MS);
        const timeout = new Promise<void>((resolve) => deadline.addEventListener("abort", () => resolve()));
        const [{ vectors, model: used }] = await Promise.all([
          embedder.embed([query.slice(0, 500)], deadline),
          Promise.race([ready(model, tools), timeout]),
        ]);
        const q = vectors[0];
        const known = space?.model === used ? space.vectors : undefined;
        if (!q || !known) return undefined;
        const scored = tools.flatMap((t) => {
          const v = known.get(keyOf(t));
          return v ? [{ t, sim: cosine(q, v) }] : [];
        });
        const best = Math.max(...scored.map((s) => s.sim));
        return scored
          .filter((s) => s.sim >= best - NEAR_BEST)
          .sort((a, b) => b.sim - a.sim)
          .map((s) => s.t);
      } catch {
        // The registry already logs a failing engine (once a minute) and skips it for a while (DECISIONS.md#d-300).
        return undefined;
      }
    },
  };
}

/**
 * Both orders mixed by rank (reciprocal rank fusion, short lists so a small k): meaning leads, and words shared with the
 * query lift a tool within it; a word match alone still comes in after the closest few.
 */
export function blend(byWords: Tool[], byMeaning: Tool[] | undefined): Tool[] {
  if (!byMeaning?.length) return byWords;
  const score = new Map<Tool, number>();
  const add = (list: Tool[], weight: number) =>
    list.forEach((t, i) => {
      score.set(t, (score.get(t) ?? 0) + weight / (FUSE_K + i));
    });
  add(byMeaning, 1);
  add(byWords, WORDS_WEIGHT);
  // Sorting is stable and meaning was added first, so a tie goes to the closer meaning.
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}
