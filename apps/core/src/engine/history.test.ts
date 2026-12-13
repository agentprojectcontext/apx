import assert from "node:assert/strict";
import { test } from "node:test";
import type { LogEntry } from "../domain/model-log.ts";
import type { ChatItem } from "../providers/types.ts";
import { DEFAULT_HISTORY_CHARS, historyBudget, MAX_HISTORY_CHARS, projectHistory, repair } from "./history.ts";
import { COMPACT_AT_BUDGET, planCompaction } from "./upkeep.ts";

const call = (id: string, name = "browser_text"): ChatItem => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id, type: "function", function: { name, arguments: "{}" } }],
});
const entries = (runs: ChatItem[][]): LogEntry[] =>
  runs.flatMap((items, r) => items.map((item, i) => ({ seq: r * 100 + i, run_id: `run${r}`, item })));
/** `n` working turns: a question, a tool read of `chars` and an answer. */
const working = (n: number, chars: number): LogEntry[] =>
  entries(
    Array.from({ length: n }, (_, i) => [
      { role: "user", content: `q${i}` },
      call(`c${i}`),
      { role: "tool", tool_call_id: `c${i}`, content: "x".repeat(chars) },
      { role: "assistant", content: `a${i}` },
    ]),
  );

test("the history budget is a share of the model's own window, capped, and the old size when the window is unknown", () => {
  // 40% of the window at 4 characters a token, never more than 200k tokens (DECISIONS.md#d-314).
  assert.equal(historyBudget("chatgpt/gpt-6-sol"), 800_000, "a 500k subscription window: 200k tokens");
  assert.equal(historyBudget("openai/gpt-6-sol"), MAX_HISTORY_CHARS, "a 1M window stops at the cap");
  assert.equal(historyBudget("anthropic/claude-haiku-4-5"), 320_000, "a 200k window: 80k tokens");
  assert.equal(historyBudget("groq/llama-4-70b"), 204_800, "a 128k window");
  assert.equal(historyBudget("cerebras/qwen-3.8-27b"), 104_857, "a 65k window gets less than the old fixed budget");
  assert.equal(historyBudget("acme/unknown-model"), DEFAULT_HISTORY_CHARS);
  assert.equal(historyBudget(undefined), DEFAULT_HISTORY_CHARS);
  // What the provider reported for the chat's last call stands over the catalog.
  assert.equal(historyBudget("acme/unknown-model", 100_000), 160_000);
  assert.equal(historyBudget("openai/gpt-6-sol", 272_000), 435_200);
});

test("history keeps whole runs with their tool output as logged, and stays within budget", () => {
  const big = "x".repeat(5000);
  const log = working(6, 5000);
  const all = projectHistory(log);
  // Before, output older than two turns became a stub, so the agent read its own work again.
  for (const id of ["c0", "c1", "c4", "c5"])
    assert.equal(all.find((m) => m.role === "tool" && m.tool_call_id === id)?.content, big);
  // The same log, one turn longer: what was sent before is the same bytes, so the provider's cache still holds.
  const longer = projectHistory(working(7, 5000));
  assert.deepEqual(longer.slice(0, all.length), all);
  // A tight budget drops the oldest runs whole, never half a run.
  const tight = projectHistory(log, 10_600);
  assert.deepEqual(
    tight.filter((m) => m.role === "user").map((m) => m.content),
    ["q4", "q5"],
  );
});

test("a chat is summarized only near its model's history budget, and the newest quarter stays verbatim", () => {
  // Twenty working turns of about 12k characters: 240k in all.
  const log = working(20, 12_000);
  const size = log.reduce((n, e) => n + JSON.stringify(e.item).length, 0);
  const budget = historyBudget("chatgpt/gpt-6-sol");
  assert.ok(size > 2 * DEFAULT_HISTORY_CHARS && size < budget * COMPACT_AT_BUDGET);
  assert.equal(planCompaction(log, undefined, false, undefined, budget), undefined, "well inside a large window");
  assert.equal(projectHistory(log, budget).filter((m) => m.role === "user").length, 20, "every turn is in view");
  // The same chat on a model with a 65k window is near its budget: it is summarized there.
  const small = historyBudget("cerebras/qwen-3.8-27b");
  const plan = planCompaction(log, undefined, false, undefined, small);
  assert.ok(plan);
  const kept = log.filter((e) => e.seq > plan.upto).reduce((n, e) => n + JSON.stringify(e.item).length, 0);
  assert.ok(kept > 0 && kept <= small * 0.25, `${kept} characters stay verbatim`);
  // Just under the threshold nothing happens; at it, it does.
  const under = working(Math.floor((budget * COMPACT_AT_BUDGET) / 12_200) - 1, 12_000);
  assert.equal(planCompaction(under, undefined, false, undefined, budget), undefined);
  assert.ok(planCompaction(working(under.length / 4 + 3, 12_000), undefined, false, undefined, budget));
});

test("a chat of many short turns is summarized before its oldest ones leave the entries a view reads", () => {
  const budget = historyBudget("chatgpt/gpt-6-sol");
  const short = (n: number) => working(n, 20);
  assert.equal(planCompaction(short(399), undefined, false, undefined, budget), undefined);
  // 1,600 entries of the 2,000 a view reads: far from the budget in characters, near the end of the view.
  const plan = planCompaction(short(400), undefined, false, undefined, budget);
  assert.ok(plan);
  assert.ok(Math.abs(plan.runs - 200) <= 2, `about half stays verbatim (${plan.runs} of 400 summarized)`);
});

test("repair starts at a user item, drops orphan results and closes unanswered calls", () => {
  const fixed = repair([
    { role: "tool", tool_call_id: "zz", content: "orphan" },
    { role: "assistant", content: "stray" },
    { role: "user", content: "hi" },
    call("a"),
    { role: "tool", tool_call_id: "nope", content: "wrong pair" },
    { role: "user", content: "next" },
  ]);
  assert.deepEqual(fixed, [
    { role: "user", content: "hi" },
    call("a"),
    { role: "tool", tool_call_id: "a", content: "not run: the turn was interrupted" },
    { role: "user", content: "next" },
  ]);
});

test("log entries from before runs were recorded are grouped per turn, so the budget applies", () => {
  const big = "y".repeat(3000);
  const legacy: LogEntry[] = [0, 1, 2, 3, 4].flatMap((i) => [
    { seq: i * 2, run_id: undefined, item: { role: "user", content: `old${i} ${big}` } },
    { seq: i * 2 + 1, run_id: undefined, item: { role: "assistant", content: "ok" } },
  ]);
  const out = projectHistory(legacy, 7000);
  assert.deepEqual(
    out.filter((m) => m.role === "user").map((m) => String(m.content).slice(0, 4)),
    ["old3", "old4"],
  );
});
