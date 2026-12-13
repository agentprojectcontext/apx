// Replays one scripted 20-turn working conversation (a task's chat: six tool reads and an answer per turn) through a
// scratch core with a scripted model, and prints what the model was sent: how much history it kept, how many times the
// chat was summarized and how much of the stored history is per-turn blocks. A lab for DECISIONS.md#d-314; nothing in
// the core calls it. Run it on two commits to compare them.
//
//   node --no-warnings scripts/context-continuity-bench.ts [--turns 20] [--model fake/gpt-6-sol] [--json]
import { createRequire } from "node:module";
import { callTool, say, scriptedLlm, startCore } from "../apps/core/src/engine/testkit.ts";
import type { ChatItem } from "../apps/core/src/providers/types.ts";
import { defineTool } from "../apps/core/src/tools/types.ts";

// zod is the core's dependency, not the repo root's: only what the one tool below needs of it is named here.
type Schemas = { z: { object(shape: Record<string, unknown>): unknown; string(): unknown } };
const { z } = createRequire(new URL("../apps/core/package.json", import.meta.url))("zod") as Schemas;
type ToolArgs = Parameters<typeof defineTool>[0]["args"];
const pathOf = (args: unknown) => (args as { path: string }).path;

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const TURNS = Number(arg("turns", "20"));
const MODEL = arg("model", "fake/gpt-6-sol");
/** A working turn as the owner's store shows one: several calls, each with the model's own notes and a long result. */
const CALLS = 6;
const OUTPUT_CHARS = 4_000;
const NOTES_CHARS = 1_500;

const SUMMARY = [
  "## Goal",
  "- Migrate the Northwind billing module.",
  "## Facts and decisions",
  "- Invoices keep the lavender prefix.",
  "## Done",
  "- Earlier parts of the migration.",
  "## Open",
  "- The remaining parts.",
  "## References",
  "- src/billing",
].join("\n");

const chars = (items: readonly ChatItem[]) => items.reduce((n, m) => n + JSON.stringify(m).length, 0);
const text = (m: ChatItem | undefined) => String(m?.content ?? "");
const said = (n: number) => `Turn ${n}: go on with part ${n} of the billing migration and tell me what is left.`;

const repoRead = defineTool({
  name: "repo_read",
  description: "Reads a file of the repository.",
  args: z.object({ path: z.string() }) as ToolArgs,
  effect: "none",
  deadlineMs: 5_000,
  title: (a) => `Read ${pathOf(a)}`,
  run: async (a) => `// ${pathOf(a)}\n${"export const line = 'billing';\n".repeat(OUTPUT_CHARS / 31)}`,
});

const llm = scriptedLlm((req, ctx) => {
  const usage = { input: Math.round(chars(req.messages) / 4), output: 80 };
  if (ctx.system.startsWith("You compress")) return { ...say(SUMMARY), model: MODEL, usage };
  if (!req.tools.length) return { ...say("Northwind billing"), model: MODEL, usage };
  const lastUser = req.messages.findLastIndex((m) => m.role === "user" && text(m).includes("Turn "));
  const turn = Number(/Turn (\d+):/.exec(text(req.messages[lastUser]))?.[1] ?? 0);
  const done = req.messages.slice(lastUser).filter((m) => m.role === "tool").length;
  if (done < CALLS) {
    const call = callTool(`c${turn}_${done}`, "repo_read", { path: `src/billing/part${turn}_${done}.ts` });
    const notes = "Reading the next writer before moving it. ".repeat(NOTES_CHARS / 42);
    return { message: { ...call.message, content: notes }, model: MODEL, usage };
  }
  return { ...say(`Part ${turn} is migrated: ${"checked and moved. ".repeat(15)}`), model: MODEL, usage };
});

const env = await startCore({ llm, aux: true, extraTools: [repoRead] });
try {
  const store = env.core.store;
  store.settings.set("model_default", JSON.stringify({ model: MODEL, router: false }));
  for (const note of [
    "The owner writes invoices for Northwind and Acme; Northwind invoices use the lavender prefix.",
    "The owner wants short answers, in Spanish, with the file paths that changed.",
    "Deploys go out on Tuesdays; never on a Friday.",
  ])
    await env.client.call("memory.add", {
      text: `${note} ${"Detail kept with the note. ".repeat(12)}`,
      scope: "agent",
      agent: "superagent",
    });
  const task = await env.client.call("tasks.create", {
    title: "Migrate the billing module",
    description: `${"Move every invoice writer to the new ledger API, one part at a time. ".repeat(6)}`,
    goal: "Every part of src/billing writes through the ledger API and its tests pass",
  });
  store.tasks.change(task.id, { plan: "- [x] Inventory\n- [~] Migrate each part\n- [ ] Run the tests" }, "superagent");
  const chat = store.threads.create({ kind: "loose", title: "Billing", agent_ids: ["superagent"], task_id: task.id });

  const rows: Array<{ turn: number; history: number; items: number; input: number; blocks: number }> = [];
  for (let n = 1; n <= TURNS; n++) {
    await env.client.call("threads.send", { thread: chat.id, text: said(n) });
    await env.settle(chat.id, 30_000);
    // Upkeep (a summary) follows a turn in the background: give it its beat before the next one.
    await new Promise((r) => setTimeout(r, 150));
    const first = llm.calls.find((c) => c.tools.length > 0 && text(c.messages.at(-1)).includes(`Turn ${n}:`));
    const history = first?.messages.slice(1, -1) ?? [];
    const input = text(first?.messages.at(-1));
    rows.push({
      turn: n,
      history: chars(history),
      items: history.length,
      input: input.length,
      blocks: input.length - said(n).length,
    });
  }
  const last = llm.calls.findLast((c) => c.tools.length > 0 && text(c.messages.at(-1)).includes(`Turn ${TURNS}:`));
  const view = last?.messages.slice(1, -1) ?? [];
  const users = view.filter((m) => m.role === "user" && /Turn \d+:/.test(text(m)));
  const result = {
    model: MODEL,
    turns: TURNS,
    summaries: llm.calls.filter((c) => text(c.messages[0]).startsWith("You compress")).length,
    history_chars_at_last_turn: chars(view),
    turns_verbatim_at_last_turn: users.length,
    tool_outputs_whole: view.filter((m) => m.role === "tool" && text(m).length > 1000).length,
    tool_outputs_stubbed: view.filter((m) => m.role === "tool" && text(m).startsWith("[earlier output")).length,
    block_chars_in_history: users.reduce(
      (n, m) => n + text(m).length - (/Turn \d+:.*$/s.exec(text(m))?.[0].length ?? 0),
      0,
    ),
    task_blocks_in_history: users.filter((m) => text(m).includes("[task]")).length,
    memory_blocks_in_history: users.filter((m) => text(m).includes("[memory:")).length,
    mean_input_chars: Math.round(rows.reduce((n, r) => n + r.input, 0) / rows.length),
    mean_block_chars_per_turn: Math.round(rows.reduce((n, r) => n + r.blocks, 0) / rows.length),
    per_turn: rows,
  };
  if (process.argv.includes("--json")) console.log(JSON.stringify(result, null, 2));
  else {
    const { per_turn, ...totals } = result;
    console.table(per_turn);
    console.table(totals);
  }
} finally {
  await env.core.close();
  await env.cleanup();
}
