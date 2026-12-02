import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { mcpBridge, rank } from "./mcp-bridge.ts";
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

test("a search for editing a photo or a video's words finds APX's tool first, in English or Spanish", () => {
  const pool = [
    tool("make_image", "Draw a new image or edit a photo (cut out, remove or change the background, retouch)."),
    tool("video_transcript", "What a video says: its captions as text."),
    tool("file_edit", "Edit a file: replace text in it."),
    tool("browser_open", "Open a page in the browser, with its background tabs."),
    tool("show_widget", "Show a chart or small tool."),
  ];
  const first = (q: string) => rank(pool, q)[0]?.name;
  assert.equal(first("remove background from this photo"), "make_image");
  assert.equal(first("editar imagen"), "make_image");
  assert.equal(first("sacale el fondo a la foto"), "make_image");
  assert.equal(first("ilustración para el logo"), "make_image");
  assert.equal(first("transcribir este video de youtube"), "video_transcript");
});
