import { fireEvent, render, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { t } from "../src/i18n";
import type { Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";

test("a completed empty agent turn leaves no row, while routine SKIP stays visible", async () => {
  const message: Message = {
    id: "quiet",
    thread_id: "home",
    seq: 1,
    author: { kind: "agent", id: "superagent" },
    parts: [],
    created_at: "2026-01-01T00:00:00Z",
  };
  const ui = await render(<ChatMessage message={message} agents={[]} runState="completed" respond={async () => {}} />);
  expect(ui.queryByTestId("chat-message")).toBeNull();
  await ui.rerender(
    <ChatMessage
      message={{ ...message, parts: [{ type: "text", text: "SKIP" }] }}
      agents={[]}
      runState="completed"
      respond={async () => {}}
    />,
  );
  expect(ui.getByText(t("quietAnswer"))).toBeTruthy();
});

test.each<{ name: string; parts: Message["parts"]; margin: number }>([
  {
    name: "actions",
    parts: [{ type: "tool", call_id: "check", tool: "shell", title: "Check the report", status: "ok" }],
    margin: 1,
  },
  {
    name: "follow-up",
    parts: [
      {
        type: "notice",
        code: "continuation.receipt",
        level: "info",
        text: "Follow-up",
        vars: {
          id: "followup",
          thread: "th_1",
          state: "pending",
          purpose: "Check the report",
          condition: "time",
          when: "2026-12-01T10:00:00Z",
        },
      },
    ],
    margin: 1,
  },
  {
    name: "answered question",
    parts: [
      {
        type: "input",
        kind: "question",
        input_id: "q",
        state: "answered",
        prompt: "Which report?",
        answer: "The latest",
      },
    ],
    margin: 1,
  },
  { name: "following answer text", parts: [{ type: "text", text: "The report is ready." }], margin: 5 },
  {
    name: "mixed text and activity",
    parts: [
      { type: "text", text: "The report is ready." },
      { type: "notice", code: "run.canceled", text: "Canceled.", level: "info" },
    ],
    margin: 5,
  },
  {
    name: "pending question",
    parts: [{ type: "input", kind: "question", input_id: "q", state: "pending", prompt: "Which report?" }],
    margin: 5,
  },
])("$name keeps the right message spacing without changing the disclosure touch area", async ({ parts, margin }) => {
  const message: Message = {
    id: "msg_spacing",
    thread_id: "th_1",
    seq: 1,
    author: { kind: "agent", id: "superagent" },
    created_at: "2026-10-21T15:00:00Z",
    parts,
  };
  const ui = await render(<ChatMessage message={message} agents={[]} respond={async () => {}} />);
  expect(StyleSheet.flatten(ui.getByTestId("chat-message").props.style).marginVertical).toBe(margin);
  if (parts[0]?.type === "tool" || (parts[0]?.type === "input" && parts[0].state === "answered"))
    expect(StyleSheet.flatten(ui.getByRole("button").props.style).minHeight).toBe(48);
});

test.each(["canceled", "completed", "failed"])(
  "a %s historical action does not inherit a later turn's wait",
  async (state) => {
    const message: Message = {
      id: "msg_old",
      thread_id: "th_1",
      seq: 1,
      run_id: "run_old",
      author: { kind: "agent", id: "superagent" },
      created_at: "2026-10-21T15:00:00Z",
      parts: [{ type: "tool", call_id: "choice", tool: "ask_owner", title: "Choose a draft", status: "running" }],
    };
    const runStates = { run_old: state, run_new: "input-required" };
    const ui = await render(
      <ChatMessage
        message={message}
        agents={[]}
        respond={async () => {}}
        waiting
        runState="input-required"
        runStates={runStates}
      />,
    );
    expect(ui.getByRole("button", { name: t("actionsOne", { n: 1 }) })).toBeTruthy();
    expect(ui.queryByText(t("actionsWaitingOne"))).toBeNull();
    await ui.rerender(
      <ChatMessage
        message={{ ...message, run_id: "run_new" }}
        agents={[]}
        respond={async () => {}}
        waiting
        runState="input-required"
        runStates={runStates}
      />,
    );
    expect(ui.getByRole("button", { name: t("actionsWaitingOne") })).toBeTruthy();
  },
);

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

const turn = {
  id: "msg_1",
  thread_id: "th_1",
  seq: 1,
  author: { kind: "agent", id: "superagent" },
  created_at: "2026-10-21T15:00:00.000Z",
  delivery: "read",
  parts: [
    { type: "skills", engine: "local", loaded: [], hinted: ["deploy"], scored: [] },
    { type: "tool", call_id: "c2", tool: "make_image", title: "A cat", status: "running" },
    { type: "browser", tab: "tab_1", url: "https://example.com/docs", title: "Docs", state: "agent" },
    {
      type: "changes",
      cwd: "~/work/acme",
      edits: true,
      files: [{ path: "src/app.ts", status: "M", added: 3, removed: 1 }],
      more: 2,
    },
  ],
} as unknown as Message;

test("an agent's turn shows its skills, the picture forming, the page and the changes", async () => {
  const ui = await render(
    <ChatMessage
      message={turn}
      agents={[{ id: "superagent", name: "Roby" }]}
      runState="working"
      thread={{ kind: "agent", agent_ids: ["superagent"] }}
      respond={async () => {}}
    />,
  );
  expect(ui.getByText("deploy?")).toBeTruthy();
  expect(ui.getByLabelText(t("imageGenerating"))).toBeTruthy();
  expect(ui.getByText(t("browserAgentBrowsing", { name: "Roby", host: "example.com/docs" }))).toBeTruthy();
  expect(ui.getByText(t("changesEdited", { n: 3 }))).toBeTruthy();
  expect(ui.getByText(t("changesMore", { n: 2 }))).toBeTruthy();
  expect(ui.getByLabelText(t("deliveryRead"))).toBeTruthy();
});

test("a project follow-up shows its original Home sender even when not on this device's agent list", async () => {
  const ui = await render(
    <ChatMessage
      message={{
        id: "relay",
        thread_id: "project",
        seq: 1,
        created_at: "2026-01-01T00:00:00Z",
        author: { kind: "agent", id: "superagent", from_home: { name: "Office helper" } },
        parts: [{ type: "text", text: "Check the project notes." }],
      }}
      agents={[]}
      thread={{ kind: "code", agent_ids: ["superagent"] }}
      respond={async () => {}}
    />,
  );
  const caption = new RegExp(t("agentReceived", { name: "Office helper" }));
  const toggle = () => ui.getByRole("button", { name: caption });
  expect(ui.getByText("Check the project notes.")).toBeTruthy();
  await fireEvent.press(toggle());
  expect(ui.queryByText("Check the project notes.")).toBeNull();
  await fireEvent.press(toggle());
  expect(ui.getByText("Check the project notes.")).toBeTruthy();
});

test.each([
  { id: "project-helper", sender: "Project helper", agents: [] },
  { id: "superagent", sender: "Claude Code", agents: [{ id: "superagent", name: "Office helper" }] },
])("a direct reply from $sender shows only the real author in Home", async ({ id, sender, agents }) => {
  const ui = await render(
    <ChatMessage
      message={{
        id: "session-reply",
        thread_id: "home",
        seq: 1,
        created_at: "2026-01-01T00:00:00Z",
        author: { kind: "agent", id, from_session: { name: sender, project: "Northwind", title: "Review" } },
        parts: [{ type: "text", text: "The review is ready." }],
      }}
      agents={agents}
      thread={{ kind: "home", agent_ids: ["superagent"] }}
      respond={async () => {}}
    />,
  );
  expect(ui.getByRole("button", { name: new RegExp(t("agentReceived", { name: sender })) })).toBeTruthy();
  expect(ui.getByText(/Review · Northwind/)).toBeTruthy();
  expect(ui.getByText("The review is ready.")).toBeTruthy();
  expect(ui.queryByText(/Office helper/)).toBeNull();
});

test("computer use reads as one thing while the agent works on it", async () => {
  const message = {
    ...turn,
    parts: [{ type: "tool", call_id: "c1", tool: "screen_click", title: "Click", status: "running" }],
  } as unknown as Message;
  const ui = await render(<ChatMessage message={message} agents={[]} respond={async () => {}} />);
  expect(ui.getByText(t("toolsComputerWorking"))).toBeTruthy();
});

test("while the agent works its plan shows as a checklist at the end of its message, with steps done", async () => {
  const message = {
    ...turn,
    parts: [
      {
        type: "plan",
        steps: [
          { step: "Check prices", state: "done" },
          { step: "Compare plans", state: "doing" },
          { step: "Write the summary", state: "pending" },
        ],
      },
      { type: "text", text: "Looking at prices" },
    ],
  } as unknown as Message;
  const ui = await render(<ChatMessage message={message} agents={[]} runState="working" respond={async () => {}} />);
  const plan = ui.getByRole("button", { name: `${t("plan")} · ${t("planDone", { done: 1, count: 3 })}` });
  expect(plan.props.accessibilityState.expanded).toBe(false);
  expect(ui.getByText(t("planDone", { done: 1, count: 3 }))).toBeTruthy();
  expect(ui.queryByText("Compare plans")).toBeNull();
  await fireEvent.press(plan);
  expect(ui.getByText("Compare plans")).toBeTruthy();
  const tree = JSON.stringify(ui.toJSON());
  expect(tree.indexOf("Looking at prices")).toBeLessThan(tree.indexOf("Write the summary"));
});

test("a table the agent wrote shows as a grid that scrolls sideways, not as pipes", async () => {
  const message = {
    ...turn,
    parts: [
      {
        type: "text",
        text: "Here's a first cut of the **Q4 launch**:\n\n| Week | What | Who |\n|---|---|---|\n| 1 | Freeze the catalog | Tomás |\n| 2 | Landing page | Vera |",
      },
    ],
  } as unknown as Message;
  const ui = await render(<ChatMessage message={message} agents={[]} respond={async () => {}} />);
  const table = ui.getByTestId("markdown-table");
  expect(table.props.horizontal).toBe(true);
  // A sideways ScrollView grows by default and left a blank band under the table on Android.
  expect(table).toHaveStyle({ flexGrow: 0 });
  expect(within(table).getByText("Week")).toBeTruthy();
  expect(within(table).getByText("Freeze the catalog")).toBeTruthy();
  expect(within(table).getByText("Vera")).toBeTruthy();
  expect(ui.queryByText(/\|/)).toBeNull();
});

test("the owner's words waiting for the agent can be sent now, taken back, edited and moved", async () => {
  const actions = {
    sendNow: jest.fn(async () => {}),
    dispatchQueued: jest.fn(async () => {}),
    dispatching: new Set<string>(),
    unsend: jest.fn(async () => {}),
    editQueued: jest.fn(async () => true),
    moveQueued: jest.fn(async () => {}),
  };
  const mine = (id: string, waiting: Message["waiting"]) =>
    ({
      ...turn,
      id,
      author: { kind: "user" },
      parts: [{ type: "text", text: `words ${id}` }],
      waiting,
    }) as unknown as Message;
  const steer = mine("steer", { until: "step" });
  const step = await render(<ChatMessage message={steer} agents={[]} respond={async () => {}} queue={{ actions }} />);
  await fireEvent.press(step.getByRole("button", { name: t("waitingSendNow") }));
  expect(actions.sendNow).toHaveBeenCalledWith(steer);
  expect(step.queryByRole("button", { name: t("waitingEdit") })).toBeNull();
  await fireEvent.press(step.getByRole("button", { name: t("waitingRemove") }));
  expect(actions.unsend).toHaveBeenCalledWith(steer);
  await step.unmount();

  const line = [mine("a", { until: "turn", run: "run_a" }), mine("b", { until: "turn", run: "run_b" })];
  const second = await render(
    <ChatMessage message={line[1] as Message} agents={[]} respond={async () => {}} queue={{ actions, line }} />,
  );
  expect(second.queryByRole("button", { name: t("waitingDown") })).toBeNull();
  await fireEvent.press(second.getByRole("button", { name: t("waitingUp") }));
  expect(actions.moveQueued).toHaveBeenCalledWith(line, line[1], -1);
  await fireEvent.press(second.getByRole("button", { name: t("waitingEdit") }));
  await fireEvent.changeText(second.getByDisplayValue("words b"), "new words");
  await fireEvent.press(second.getByRole("button", { name: t("save") }));
  expect(actions.editQueued).toHaveBeenCalledWith(line[1], "new words");
  await second.unmount();
});

test("a message the agent took after it waited reads as taken", async () => {
  const waiting = {
    ...turn,
    id: "w1",
    author: { kind: "user" },
    parts: [{ type: "text", text: "hey" }],
  } as unknown as Message;
  const ui = await render(
    <ChatMessage message={{ ...waiting, waiting: { until: "step" } }} agents={[]} respond={async () => {}} />,
  );
  expect(ui.queryByText(t("waitingTaken"))).toBeNull();
  await ui.rerender(<ChatMessage message={waiting} agents={[]} respond={async () => {}} />);
  expect(ui.getByText(t("waitingTaken"))).toBeTruthy();
});

test("a message that came in on another app, or in Chrome, says so; in that app's own chat it does not", async () => {
  const channels = [{ id: "tg_1", type: "telegram", label: "Telegram" }];
  const said = (via: string) =>
    ({
      ...turn,
      id: `m_${via}`,
      author: { kind: "user" },
      parts: [{ type: "text", text: "hi" }],
      via,
    }) as unknown as Message;
  const home = { kind: "loose", agent_ids: ["superagent"] };
  const ui = await render(
    <ChatMessage message={said("tg_1")} agents={[]} thread={home} channels={channels} respond={async () => {}} />,
  );
  expect(ui.getByLabelText(t("viaReceived", { channel: "Telegram" }))).toBeTruthy();
  await ui.rerender(
    <ChatMessage message={said("chrome")} agents={[]} thread={home} channels={channels} respond={async () => {}} />,
  );
  expect(ui.getByLabelText(t("viaReceived", { channel: "Chrome" }))).toBeTruthy();
  await ui.rerender(
    <ChatMessage
      message={said("tg_1")}
      agents={[]}
      thread={{ ...home, channel: { id: "tg_1" } }}
      channels={channels}
      respond={async () => {}}
    />,
  );
  expect(ui.queryByLabelText(t("viaReceived", { channel: "Telegram" }))).toBeNull();
});

test("a page the agent uses in the owner's Chrome says so, not that it browses in APX", async () => {
  const message = {
    ...turn,
    parts: [
      { type: "browser", tab: "t1", url: "https://example.com/a", title: "A", state: "agent", environment: "chrome" },
    ],
  } as unknown as Message;
  const ui = await render(
    <ChatMessage message={message} agents={[{ id: "superagent", name: "Roby" }]} respond={async () => {}} />,
  );
  expect(ui.getByText(t("browserInChrome", { name: "Roby" }))).toBeTruthy();
});

test("a teammate's answer held for the others asked in the same turn says how many came in", async () => {
  const message = {
    ...turn,
    parts: [
      {
        type: "subthread",
        thread_id: "th_2",
        agent_id: "superagent",
        title: "Check prices",
        status: "completed",
        held: { got: 1, of: 3 },
      },
    ],
  } as unknown as Message;
  const ui = await render(<ChatMessage message={message} agents={[]} respond={async () => {}} />);
  expect(ui.queryByText(t("subthreadHeld", { got: 1, of: 3 }))).toBeNull();
  await fireEvent.press(ui.getByRole("button"));
  expect(ui.getByText(t("subthreadHeld", { got: 1, of: 3 }))).toBeTruthy();
});

test("a reply a fallback model gave says so next to the model", async () => {
  const message = {
    ...turn,
    model: "gemini/flash",
    parts: [
      { type: "text", text: "Done." },
      { type: "notice", code: "engine.fallback", level: "info", text: "x", vars: { model: "a", why: "b", to: "c" } },
    ],
  } as unknown as Message;
  const ui = await render(
    <ChatMessage message={message} agents={[{ id: "superagent", name: "Roby" }]} respond={async () => {}} />,
  );
  expect(ui.getByText(new RegExp(t("modelFallback")))).toBeTruthy();
});

test("an engine session an agent opened reads as the engine: in its chat and in the agent's card", async () => {
  const answer = { ...turn, run_id: "run_1", parts: [{ type: "text", text: "Reviewed." }] } as unknown as Message;
  const inSession = await render(
    <ChatMessage
      message={answer}
      agents={[{ id: "superagent", name: "Roby" }]}
      thread={{ kind: "code", agent_ids: ["superagent"], engine: "claude" }}
      respond={async () => {}}
    />,
  );
  expect(inSession.getAllByText(/Claude Code/).length).toBeGreaterThan(0);
  expect(inSession.queryByText(/Roby/)).toBeNull();
  // The task the agent sent is its own words, not the engine's.
  const task = { ...turn, parts: [{ type: "text", text: "Review the login change" }] } as unknown as Message;
  const asked = await render(
    <ChatMessage
      message={task}
      agents={[{ id: "superagent", name: "Roby" }]}
      thread={{ kind: "code", agent_ids: ["superagent"], engine: "claude" }}
      respond={async () => {}}
    />,
  );
  expect(asked.queryByText(/Claude Code/)).toBeNull();
  const card = {
    ...turn,
    parts: [
      {
        type: "subthread",
        thread_id: "th_3",
        agent_id: "superagent",
        engine: "claude",
        title: "Review the login change",
        state: "working",
      },
    ],
  } as unknown as Message;
  const inCaller = await render(
    <ChatMessage message={card} agents={[{ id: "superagent", name: "Roby" }]} respond={async () => {}} />,
  );
  expect(inCaller.queryByText("Roby → Claude Code")).toBeNull();
  await fireEvent.press(inCaller.getByRole("button"));
  expect(inCaller.getByText("Roby → Claude Code")).toBeTruthy();
});
