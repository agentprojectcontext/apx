import assert from "node:assert/strict";
import { test } from "node:test";
import { inboxItems } from "./inboxItems.ts";
import type { Notice, PendingInput, Routine, Task, Thread, Workspace } from "./useWorkspace";

const thread = (id: string, extra: Partial<Thread> = {}): Thread => ({
  id,
  kind: "loose",
  title: `Chat ${id}`,
  agent_ids: ["agent-1"],
  state: "idle",
  preview: "",
  unread: 0,
  updated_at: "2026-10-07T10:00:00Z",
  ...extra,
});
const notice = (id: string, extra: Partial<Notice>): Notice => ({
  id,
  kind: "agent",
  level: "info",
  title: id,
  body: "",
  created_at: "2026-10-07T10:00:00Z",
  ...extra,
});
const input = (id: string, extra: Partial<PendingInput> = {}): PendingInput => ({
  id,
  run_id: "run",
  thread_id: "t1",
  agent_id: "agent-1",
  kind: "confirm",
  prompt: `Publish ${id}?`,
  state: "pending",
  ...extra,
});
const data = (extra: Partial<Workspace>) => ({
  notices: [],
  inputs: [],
  threads: [thread("t1", { project_id: "p1" })],
  projects: [{ id: "p1", name: "Acme" }],
  routines: [],
  tasks: [],
  channels: [],
  pairings: [],
  ...extra,
});

test("a pending confirmation is an approval card that approves in place, ahead of the notices", () => {
  const items = inboxItems(
    data({
      inputs: [input("i1"), input("i2", { state: "answered" })],
      notices: [
        notice("n-input", { kind: "input", ref: "i1", created_at: "2026-10-07T09:00:00Z" }),
        notice("n-agent", { thread_id: "t1", created_at: "2026-10-07T11:00:00Z" }),
      ],
    }),
  );
  assert.deepEqual(
    items.map((item) => item.id),
    ["input:i1", "notice:n-agent"],
  );
  const [approval] = items;
  assert.equal(approval?.label, "inboxApproval");
  assert.equal(approval?.context, "Acme · Chat t1");
  assert.deepEqual(approval?.primary.action, { kind: "approve", input: "i1" });
  assert.equal(approval?.notice?.id, "n-input");
});

test("a question from a task's session says the task, not the stage the session is named after", () => {
  const [item] = inboxItems(
    data({
      inputs: [input("i1")],
      threads: [thread("t1", { title: "Pick the cover", project_id: "p1", task_id: "task-1" })],
      tasks: [{ id: "task-1", title: "Renew the catalog" }] as Workspace["tasks"],
    }),
  );
  assert.equal(item?.context, "Acme · Renew the catalog");
});

test("public copies never offer inbox approval, including longer scopes", () => {
  for (const extra of [
    { artifact_draft: "00000000-0000-4000-8000-000000000001" },
    { tool: "apx_settings", artifact_draft: "00000000-0000-4000-8000-000000000001" },
  ]) {
    const [item] = inboxItems(
      data({ inputs: [input("copy", { ...extra, approval_scopes: ["once", "session", "always"] })] }),
    );
    assert.equal(item?.reviewOnComputer, true);
    assert.deepEqual(item?.primary.action, { kind: "open", thread: "t1" });
    assert.equal(item?.more, undefined);
  }
});

test("a confirmation that can last longer offers approving for the session and always", () => {
  const [item] = inboxItems(data({ inputs: [input("c", { approval_scopes: ["once", "session", "always"] })] }));
  assert.equal(item?.primary.label, "approveOnce");
  assert.deepEqual(
    item?.more?.map((m) => m.action),
    [
      { kind: "approve", input: "c", scope: "session" },
      { kind: "approve", input: "c", scope: "always" },
    ],
  );
});

test("browser JavaScript opens the chat for full source review instead of approving from the inbox preview", () => {
  const [item] = inboxItems(
    data({
      inputs: [
        input("js", {
          tool: "browser_evaluate",
          detail: "https://example.test\nconst value = 1;",
          approval_scopes: ["once", "tab", "turn"],
        }),
      ],
    }),
  );
  assert.deepEqual(item?.primary.action, { kind: "open", thread: "t1" });
  assert.equal(item?.more, undefined);
  assert.equal(item?.body, "https://example.test\nconst value = 1;");
});

test("a question opens its chat to answer and shows its options", () => {
  const [item] = inboxItems(data({ inputs: [input("q", { kind: "question", options: ["Yes", "No"] })] }));
  assert.equal(item?.label, "inboxQuestion");
  assert.equal(item?.quote, "Yes · No");
  assert.deepEqual(item?.primary.action, { kind: "open", thread: "t1" });
});

test("read notices leave; a failed routine offers to run it again", () => {
  const routine = { id: "r1", name: "backup-db", last: { run_id: "run-9" } } as Routine;
  const renamed = { id: "r2", name: "old-name" } as Routine;
  const items = inboxItems(
    data({
      routines: [renamed, routine],
      notices: [
        notice("old", { read_at: "2026-10-07T10:30:00Z" }),
        notice("fail", { kind: "routine", level: "error", title: "old-name", ref: "run-9", thread_id: "t1" }),
      ],
    }),
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.label, "inboxFailed");
  assert.equal(items[0]?.tone, "danger");
  assert.deepEqual(items[0]?.primary.action, { kind: "rerun", routine: "r1" });
});

test("a task waiting on the owner reads as blocked and is answered on its page", () => {
  const [item] = inboxItems(data({ notices: [notice("task", { kind: "task", thread_id: "t1", ref: "task-1" })] }));
  assert.equal(item?.label, "inboxBlocked");
  assert.equal(item?.tone, "warning");
  assert.deepEqual(item?.primary, { label: "reply", action: { kind: "task", task: "task-1" } });
});

test("what a person asked goes to an agent or is answered in their chat, not in the task's empty one", () => {
  const asked = {
    id: "task_1",
    title: "Request from Alex: a quote",
    state: "open",
    kind: "commitment",
    owed_by: "owner",
    person_id: "p1",
    person_name: "Alex",
    awaits_owner: true,
  } as Task;
  const chats = ["2026-10-06T10:00:00Z", "2026-10-07T10:00:00Z"].map((updated_at, i) =>
    thread(`chat${i}`, { updated_at, channel: { id: "wa", conversation: `c${i}`, person_id: "p1" } }),
  );
  const notices = [notice("n1", { kind: "task", ref: "task_1", thread_id: "work" })];
  const [item] = inboxItems(data({ notices, tasks: [asked], threads: [thread("work"), ...chats] }));
  assert.equal(item?.label, "inboxRequest");
  assert.deepEqual(item?.primary, { label: "tkConvert", action: { kind: "start", task: "task_1" } });
  assert.deepEqual(item?.secondary, { label: "writeThem", action: { kind: "open", thread: "chat1" } });
  assert.deepEqual(item?.more, [{ label: "view", action: { kind: "task", task: "task_1" } }]);
  // Nobody to write to here: it can still be seen. Once an agent has it, it is a task like any other.
  const [alone] = inboxItems(data({ notices, tasks: [asked] }));
  assert.deepEqual(alone?.secondary, { label: "view", action: { kind: "task", task: "task_1" } });
  const [given] = inboxItems(data({ notices, tasks: [{ ...asked, kind: "task", assignee: "agent-1" }] }));
  assert.deepEqual(given?.primary, { label: "reply", action: { kind: "task", task: "task_1" } });
});

test("a finished run opens its chat; a failed one reads as failed; a session shows its terminal", () => {
  const items = inboxItems(
    data({
      threads: [thread("t1"), thread("s1", { kind: "code", title: "Claude Code" })],
      notices: [
        notice("ok", { kind: "run", thread_id: "t1", created_at: "2026-10-07T12:00:00Z" }),
        notice("bad", { kind: "run", level: "error", thread_id: "s1", created_at: "2026-10-07T11:00:00Z" }),
        notice("code", { kind: "run", thread_id: "s1", created_at: "2026-10-07T10:00:00Z" }),
      ],
    }),
  );
  assert.deepEqual(
    items.map((item) => [item.label, item.tone, item.icon]),
    [
      ["inboxFinished", "brand", undefined],
      ["inboxFailed", "danger", "TriangleAlert"],
      ["inboxFinished", "brand", "Terminal"],
    ],
  );
  assert.equal(items[0]?.agentId, "agent-1");
  assert.deepEqual(items[0]?.primary.action, { kind: "open", thread: "t1" });
});

test("a kind this app does not know yet shows as a plain notice with the generic icon", () => {
  const [item] = inboxItems(data({ notices: [notice("x", { kind: "engine", thread_id: "t1" })] }));
  assert.equal(item?.label, "inboxNotice");
  assert.equal(item?.icon, "Bell");
});

test("a delegated session a limit stopped offers Continue on its card; other agent notices stay plain", () => {
  const items = inboxItems(
    data({
      notices: [
        notice("stuck", { level: "warn", thread_id: "t1", ref: "th_sub", body: "Cody ran out of steps" }),
        notice("news", { level: "warn", thread_id: "t1" }),
      ],
    }),
  );
  const stuck = items.find((i) => i.id === "notice:stuck");
  assert.equal(stuck?.label, "inboxStopped");
  assert.deepEqual(stuck?.primary, { label: "delegationContinue", action: { kind: "continue", session: "th_sub" } });
  assert.deepEqual(stuck?.secondary.action, { kind: "open", thread: "th_sub" });
  assert.notEqual(items.find((i) => i.id === "notice:news")?.primary.label, "delegationContinue");
});

test("a calendar event's reminder offers to stop that event's reminders, for its whole series", () => {
  const [item] = inboxItems(
    data({ notices: [notice("n1", { kind: "due", title: "Merienda", body: "At 17:00", ref: "event:merienda" })] }),
  );
  assert.equal(item?.label, "inboxEvent");
  assert.deepEqual(item?.primary, { label: "done", action: { kind: "dismiss" } });
  assert.deepEqual(item?.secondary, {
    label: "muteEvent",
    action: { kind: "muteEvent", series: "merienda", title: "Merienda" },
  });
});

test("a deletion approval previews what goes, not the command", () => {
  const [approval] = inboxItems(
    data({
      inputs: [
        input("i1", {
          detail: "build/old\n\nCommand: rm -rf build/old",
          deletion: {
            items: ["build/old", "The branch fix/old, even with work not merged"],
            command: "rm -rf build/old",
          },
        }),
      ],
    }),
  );
  assert.equal(approval?.body, "build/old\nThe branch fix/old, even with work not merged");
});

/** What each button of a card does: none may promise to open something the card does not have. */
const actions = (item: ReturnType<typeof inboxItems>[number] | undefined) => [
  item?.primary.action,
  item?.secondary.action,
];

test("a contact's request is a task with no conversation: its card opens the task", () => {
  const [item] = inboxItems(
    data({ notices: [notice("n1", { kind: "task", title: "Request from Alex: a quote", ref: "task_1" })] }),
  );
  assert.deepEqual(item?.primary, { label: "view", action: { kind: "task", task: "task_1" } });
});

test("a task ready for review opens the task, even when it has a conversation", () => {
  const [item] = inboxItems(data({ notices: [notice("n1", { kind: "task", ref: "review:task_1", thread_id: "t1" })] }));
  assert.deepEqual(item?.primary, { label: "view", action: { kind: "task", task: "task_1" } });
});

test("a due reminder with no conversation opens its task; several proposed ones open the tasks", () => {
  const items = inboxItems(
    data({
      notices: [
        notice("due", { kind: "due", ref: "task_2", created_at: "2026-10-07T12:00:00Z" }),
        notice("proposed", { kind: "task", ref: "proposal-author:agent-1" }),
      ],
    }),
  );
  assert.deepEqual(items[0]?.primary.action, { kind: "task", task: "task_2" });
  assert.deepEqual(items[1]?.primary.action, { kind: "place", place: "tasks" });
});

test("someone who wants to write on a channel is let in or ignored from the card", () => {
  const [item] = inboxItems(
    data({
      notices: [notice("n1", { kind: "channel", title: "Alex", body: "Approve it there", ref: "pairing:ABC123" })],
      channels: [{ id: "wa", type: "whatsapp", label: "Sales", enabled: true, agent_id: "agent-1" }],
      pairings: [
        { code: "ABC123", channel: "wa", external_id: "15550100000@s.whatsapp.net", name: "Alex", text: "Hi, it's me" },
      ],
    }),
  );
  assert.equal(item?.label, "inboxAccess");
  // The name is whatever the stranger chose: where they write from is what tells who it is.
  assert.equal(item?.from, "+15550100000");
  assert.equal(item?.context, "WhatsApp · Sales");
  assert.equal(item?.body, undefined);
  assert.equal(item?.quote, "Hi, it's me");
  assert.deepEqual(item?.primary, {
    label: "approveContact",
    action: { kind: "pairing", code: "ABC123", decision: "contact" },
  });
  assert.deepEqual(item?.secondary, {
    label: "ignore",
    action: { kind: "pairing", code: "ABC123", decision: "deny" },
  });
});

test("a channel still called like its app is said once", () => {
  const [item] = inboxItems(
    data({
      notices: [notice("n1", { kind: "channel", title: "Alex", ref: "pairing:ABC123" })],
      channels: [{ id: "tg", type: "telegram", label: "Telegram", enabled: true, agent_id: "agent-1" }],
      pairings: [{ code: "ABC123", channel: "tg", external_id: "100200", name: "Alex" }],
    }),
  );
  assert.equal(item?.context, "Telegram");
  assert.equal(item?.from, "100200");
});

test("someone whose address is not known cannot be approved, only ignored", () => {
  const [item] = inboxItems(
    data({ notices: [notice("n1", { kind: "channel", title: "Alex", ref: "pairing:ABC123" })] }),
  );
  const ignore = { label: "ignore", action: { kind: "pairing", code: "ABC123", decision: "deny" } };
  assert.deepEqual(item?.primary, ignore);
  assert.deepEqual(item?.secondary, ignore);
});

test("no card offers to open a conversation its notice does not have", () => {
  const kinds = ["task", "due", "routine", "channel", "agent", "run", "engine"];
  for (const kind of kinds)
    for (const level of ["info", "warn", "error"] as const)
      for (const ref of [undefined, "x", "task_1"]) {
        const [item] = inboxItems(data({ notices: [notice("n", { kind, level, ...(ref ? { ref } : {}) })] }));
        for (const action of actions(item))
          assert.ok(action?.kind !== "open" || action.thread, `${kind} ${level} ${ref}: a button that opens nothing`);
      }
});

test("work that stopped opens its task, and a project with two versions of its agents the page that picks one", () => {
  const items = inboxItems(
    data({
      notices: [
        notice("stuck", { kind: "task", ref: "stuck:task_1", thread_id: "t1", created_at: "2026-10-07T12:03:00Z" }),
        notice("work", { kind: "run", ref: "work:task_1", thread_id: "t1", created_at: "2026-10-07T12:02:00Z" }),
        notice("folder", {
          kind: "agent",
          level: "warn",
          ref: "agent-folder:p_1",
          created_at: "2026-10-07T12:01:00Z",
        }),
      ],
    }),
  );
  assert.deepEqual(items[0]?.primary.action, { kind: "task", task: "task_1" });
  assert.deepEqual(items[1]?.primary.action, { kind: "task", task: "task_1" });
  assert.deepEqual(items[2]?.primary.action, { kind: "folder", project: "p_1" });
});
