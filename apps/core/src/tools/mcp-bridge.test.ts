import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { mcpBridge, rank } from "./mcp-bridge.ts";
import { blend, type Embedder, type ToolMeaning, toolMeaning } from "./tool-meaning.ts";
import { defineTool, type Tool } from "./types.ts";

const tool = (name: string, description = name): Tool =>
  defineTool({
    name,
    description,
    args: z.object({}),
    effect: "none",
    deadlineMs: 30_000,
    title: () => name,
    run: async () => "",
  });

test("tools outside an agent's focus are named in tool_search beside APX's rarely used ones, and listed as APX's", async () => {
  const own = [tool("show_widget"), tool("shell", "run a command")];
  const [search] = mcpBridge(
    [],
    async () => own,
    [],
    own.map((t) => t.name),
  );
  assert.match(search?.description ?? "", /Documents and widgets: show_widget; Your other tools: shell\./);
  const run = search?.run as unknown as (a: object) => Promise<string>;
  const listed = await run({ server: "apx" });
  assert.match(listed, /- show_widget: /);
  assert.match(listed, /- shell: run a command/);
});

const POOL = [
  tool("make_image", "Draw a new image or edit a photo (cut out, remove or change the background, retouch)."),
  tool("video_transcript", "What a video says: its captions as text."),
  tool("file_edit", "Edit a file: replace text in it."),
  tool("browser_open", "Open a page in the browser, with its background tabs."),
  tool("show_widget", "Show a chart or small tool."),
];

/** Searches POOL as a turn's tool_search does, with or without an embedding engine. */
async function search(query: string, meaning?: ToolMeaning): Promise<string> {
  const [found] = mcpBridge(
    [],
    async () => POOL,
    [],
    POOL.map((t) => t.name),
    meaning,
  );
  const run = found?.run as unknown as (a: object) => Promise<string>;
  return run({ query });
}
const firstOf = (out: string) => /^## (\S+)/.exec(out)?.[1];

/** A stand-in for a multilingual engine: words of either language land on the same axis of meaning. */
const AXES = [
  ["image", "photo", "picture", "background", "retouch", "foto", "imagen", "fondo", "retocar"],
  ["video", "captions", "transcribe", "transcribir", "subtitulos"],
  ["file", "text", "archivo", "texto"],
  ["browser", "page", "tabs", "navegador", "pagina"],
  ["chart", "grafico"],
];
const fakeEngine = (calls: string[][] = []): Embedder => ({
  embeddingModel: () => "fake/multilingual",
  async embed(texts) {
    calls.push(texts);
    const vectors = texts.map((text) => {
      const ws = text.toLowerCase().match(/\p{L}+/gu) ?? [];
      return Float32Array.from(AXES, (axis) => 0.01 + ws.filter((w) => axis.includes(w)).length);
    });
    return { vectors, model: "fake/multilingual" };
  },
});

test("by words alone, a search for editing a photo or a video's words finds APX's tool first", () => {
  const first = (q: string) => rank(POOL, q)[0]?.name;
  assert.equal(first("remove background from this photo"), "make_image");
  assert.equal(first("transcribe this video"), "video_transcript");
  // A two-letter word ("el", "de") is no part of a name: "channel" and "video" do not match it.
  const named = [tool("channel_list", "List the channels."), ...POOL];
  assert.deepEqual(rank(named, "el de"), []);
});

test("meaning leads the blend: a tool matched only by a stray word does not pass the closest in meaning", () => {
  const [image, , , browser, widget] = POOL as [Tool, Tool, Tool, Tool, Tool];
  assert.deepEqual(blend([browser], [image, widget]), [image, widget, browser]);
  // Shared words lift a tool among those close in meaning.
  assert.equal(blend([widget], [image, widget])[0], widget);
  assert.deepEqual(blend([browser], undefined), [browser]);
});

test("with an embedding engine, a Spanish search finds the tool described in English", async () => {
  const calls: string[][] = [];
  const meaning = toolMeaning(fakeEngine(calls));
  assert.equal(firstOf(await search("editar una foto, quitar el fondo", meaning)), "make_image");
  assert.equal(firstOf(await search("transcribir este video", meaning)), "video_transcript");
  // Tools' descriptions were embedded once; later searches embed only the query.
  assert.equal(calls.filter((c) => c.length > 1).length, 1);
  assert.equal(firstOf(await search("remove background from this photo", meaning)), "make_image");
});

test("with no embedding engine, or one that fails, the search goes on by words without an error", async () => {
  const none = toolMeaning({ embeddingModel: () => undefined, embed: () => Promise.reject(new Error("unused")) });
  const down = toolMeaning({ embeddingModel: () => "x/y", embed: () => Promise.reject(new Error("not reachable")) });
  for (const meaning of [undefined, none, down]) {
    assert.equal(firstOf(await search("remove background from this photo", meaning)), "make_image");
    assert.match(await search("editar una foto, quitar el fondo", meaning), /^nothing matches/);
  }
});
