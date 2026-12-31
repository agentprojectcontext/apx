// A tiny ACP agent for tests: offers two models, asks permission to edit, reports a tool call and answers; asked to,
// it sends a plan. With
// FAKE_SIGNED_OUT it is a CLI nobody signed in to, whose `authenticate` would open a browser (counted in FAKE_AUTH_LOG).
import fs from "node:fs";
import readline from "node:readline";

const rl = readline.createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
let model = "m1";
let nextId = 1000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((res) => {
    const id = ++nextId;
    waiting.set(id, res);
    out({ id, method, params });
  });
const update = (sessionId, update) => out({ method: "session/update", params: { sessionId, update } });
rl.on("line", async (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) return waiting.get(m.id)?.(m.result);
  if (m.method === "initialize")
    return out({
      id: m.id,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } },
    });
  if (m.method === "authenticate") {
    fs.appendFileSync(process.env.FAKE_AUTH_LOG ?? "", "browser opened\n");
    return out({ id: m.id, result: {} });
  }
  if (process.env.FAKE_SIGNED_OUT && (m.method === "session/new" || m.method === "session/load"))
    return out({ id: m.id, error: { code: -32000, message: "Authentication required" } });
  if (m.method === "session/list")
    return out({
      id: m.id,
      result: {
        sessions: [
          { sessionId: "own-1", cwd: process.cwd(), title: "Count the shelves", updatedAt: "2026-10-02T10:00:00.000Z" },
        ],
      },
    });
  // A session somebody had with it on their own: loading it says it all again.
  if (m.method === "session/load" && m.params.sessionId === "own-1") {
    const said = (sessionUpdate, text) => update("own-1", { sessionUpdate, content: { type: "text", text } });
    said("user_message_chunk", "How many shelves?");
    said("agent_message_chunk", "There are ");
    said("agent_message_chunk", "four.");
  }
  if (m.method === "session/new" || m.method === "session/load")
    return out({
      id: m.id,
      result: {
        sessionId: m.params.sessionId ?? "fake-session-1",
        configOptions: [
          {
            id: "model",
            category: "model",
            currentValue: model,
            options: [
              { value: "m1", name: "M1" },
              { value: "m2", name: "M2" },
            ],
          },
        ],
      },
    });
  if (m.method === "session/set_config_option") {
    model = m.params.value;
    return out({ id: m.id, result: {} });
  }
  if (m.method === "session/prompt") {
    const sid = m.params.sessionId;
    const text = m.params.prompt[0].text;
    // Its plan as ACP updates (the whole plan each time), or as a to-do tool's call as OpenCode sends it.
    if (text.includes("plan it")) {
      const entry = (content, status) => ({ content, priority: "medium", status });
      update(sid, {
        sessionUpdate: "plan",
        entries: [entry("Count shelf A", "in_progress"), entry("Count shelf B", "pending")],
      });
      update(sid, {
        sessionUpdate: "plan",
        entries: [entry("Count shelf A", "completed"), entry("Count shelf B", "in_progress")],
      });
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "planned" } });
      return out({ id: m.id, result: { stopReason: "end_turn" } });
    }
    if (text.includes("todo it")) {
      const todos = [
        { content: "Count shelf A", status: "completed", priority: "high", id: "1" },
        { content: "Skip shelf C", status: "cancelled", priority: "low", id: "2" },
        { content: "Count shelf B", status: "pending", priority: "high", id: "3" },
      ];
      update(sid, {
        sessionUpdate: "tool_call",
        toolCallId: "td1",
        title: "todowrite",
        kind: "other",
        status: "pending",
        rawInput: { todos },
      });
      update(sid, { sessionUpdate: "tool_call_update", toolCallId: "td1", status: "completed" });
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "listed" } });
      return out({ id: m.id, result: { stopReason: "end_turn" } });
    }
    // Garbage an agent might print: none of it may take the core down.
    process.stdout.write('null\n[1,2]\n"text"\n');
    out({ method: "session/update" });
    out({ method: "session/update", params: { update: null } });
    // A reading command: allowed by the same classifier as APX's shell tool, without asking.
    const ls = await ask("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "t0", title: "ls", kind: "execute", rawInput: { command: "ls -la" } },
      options: [
        { optionId: "yes", kind: "allow_once", name: "Allow" },
        { optionId: "no", kind: "reject_once", name: "Reject" },
      ],
    });
    if (ls?.outcome?.optionId !== "yes") throw new Error("ls should have been allowed");
    update(sid, {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Edit notes.md",
      kind: "edit",
      status: "pending",
    });
    const perm = await ask("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "t1", title: "Edit notes.md", kind: "edit" },
      options: [
        { optionId: "yes", kind: "allow_once", name: "Allow" },
        { optionId: "no", kind: "reject_once", name: "Reject" },
      ],
    });
    const allowed = perm?.outcome?.optionId === "yes";
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: allowed ? "completed" : "failed" });
    const hasInstructions = text.includes("<apx_instructions>");
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `model=${model} ` } });
    update(sid, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: `edit=${allowed ? "allowed" : "rejected"} instructions=${hasInstructions}` },
    });
    return out({ id: m.id, result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5 } } });
  }
  if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: "no" } });
});
