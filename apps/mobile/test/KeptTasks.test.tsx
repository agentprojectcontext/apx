// The phone's Tasks: its four lists with their filter and search, a task an agent keeps, and the log of its work.
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { isNewChat } from "../src/chat/newChat";
import { emptyWorkspace, type Task, type Thread, type Workspace } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { TaskDetailPage } from "../src/pages/TaskDetailPage";
import { TasksPage } from "../src/pages/TasksPage";
import { TaskWorkPage } from "../src/pages/TaskWorkPage";

jest.mock("../src/chat/mediaFiles", () => ({}));

const AT = "2026-10-18T10:00:00Z";
const task = (id: string, more: Partial<Task> = {}): Task => ({
  id,
  title: id,
  kind: "task",
  priority: "normal",
  status: "todo",
  state: "open",
  awaits_owner: false,
  thread_id: `thr_${id}`,
  activity_at: AT,
  updated_at: AT,
  list: "tasks",
  view: "working",
  ...more,
});
const agent = { id: "agt_nova", name: "Nova", kind: "secretary" } as Workspace["agents"][number];
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const api = (more: object = {}) => ({
  detail: jest.fn(async () => ({ events: [], comments: [], sessions: [], stages: [] })),
  update: jest.fn(),
  close: jest.fn(async (item: Task) => item),
  remove: jest.fn(async () => {}),
  pause: jest.fn(async () => task("one")),
  work: jest.fn(),
  toChat: jest.fn(),
  tell: jest.fn(async () => {}),
  start: jest.fn(async () => task("one")),
  ...more,
});
const list = (tasks: Task[], actions = api(), more: { create?: jest.Mock; loadEnded?: () => Promise<void> } = {}) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TasksPage
      openDeleted={jest.fn()}
      data={{ ...emptyWorkspace, agents: [agent], tasks }}
      actions={actions as never}
      open={jest.fn()}
      create={jest.fn()}
      openThread={jest.fn()}
      {...more}
    />
  </SafeAreaProvider>
);
const page = (
  item: Task,
  actions = api(),
  openThread = jest.fn(),
  openWork = jest.fn(),
  { talk = jest.fn(), threads = [] }: { talk?: jest.Mock; threads?: Thread[] } = {},
) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TaskDetailPage
      task={item}
      data={{ ...emptyWorkspace, agents: [agent], threads }}
      actions={actions as never}
      back={jest.fn()}
      openThread={openThread}
      talk={talk}
      openWork={openWork}
    />
  </SafeAreaProvider>
);

const tab = (name: string, n: number) => ({ name: `${name} ${n}` });
const four = [
  task("Trip", { summary: "Comparing flights", view: "waiting" }),
  task("Prices", { view: "working", assignee: "agt_nova", project_id: "acme" }),
  task("Idea", { list: "ideas", view: "queued" }),
  task("Milk", { list: "errands", kind: "errand", view: "queued" }),
  task("Call", { list: "commitments", kind: "commitment", view: "queued" }),
  task("Old trip", { state: "done", view: "closed" }),
];

test("tasks, errands, ideas and commitments are four lists", async () => {
  const ui = await render(list(four));
  expect(ui.getByText(/Comparing flights/)).toBeVisible();
  expect(ui.getByText(new RegExp(t("tkAwaitsYou")))).toBeVisible();
  for (const [name, title] of [
    [t("tkErrands"), "Milk"],
    [t("tkIdeas"), "Idea"],
    [t("tasksCommitments"), "Call"],
  ] as const) {
    expect(ui.queryByText(title)).toBeNull();
    await fireEvent.press(ui.getByRole("tab", tab(name, 1)));
    expect(ui.getByText(title)).toBeVisible();
    expect(ui.queryByText("Trip")).toBeNull();
  }
  await ui.unmount();
});

test("the filter narrows the four lists: to-dos are a status of all, and a chip takes it out", async () => {
  const ui = await render(list(four));
  await fireEvent.press(ui.getByRole("button", { name: t("tkFilter") }));
  await fireEvent.press(ui.getByText(t("tkStandPending")));
  await waitFor(() => expect(ui.queryByText("Prices")).toBeNull());
  expect(ui.getByText("Trip")).toBeVisible();
  expect(ui.getByRole("tab", tab(t("tasksTasks"), 1))).toBeVisible();
  expect(ui.getByRole("tab", tab(t("tkErrands"), 1))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkFilterRemove", { name: t("tkStandPending") }) }));
  expect(ui.getByText("Prices")).toBeVisible();
  await ui.unmount();
});

test("the filter keeps one agent's tasks", async () => {
  const ui = await render(list(four));
  await fireEvent.press(ui.getByRole("button", { name: t("tkFilter") }));
  await fireEvent.press(ui.getByText(t("tkFilterAnyone")));
  await fireEvent.press(ui.getByText("Nova"));
  expect(ui.getByText("Prices")).toBeVisible();
  expect(ui.queryByText("Trip")).toBeNull();
  await ui.unmount();
});

test("the search looks in the four lists at once, keeps the filter at hand, and reaches what ended", async () => {
  const loadEnded = jest.fn(async () => {});
  const ui = await render(
    list([...four, task("Trip photos", { list: "ideas", view: "queued" })], api(), { loadEnded }),
  );
  expect(loadEnded).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: t("searchTasks") }));
  await fireEvent.changeText(ui.getByLabelText(t("searchTasks")), "TRIP");
  await waitFor(() => expect(ui.queryByText("Prices")).toBeNull());
  expect(ui.getByText("Trip")).toBeVisible();
  expect(ui.getByText("Trip photos")).toBeVisible();
  expect(loadEnded).toHaveBeenCalled();
  await fireEvent.press(ui.getByText(`${t("tkClosed")} · 1`));
  expect(ui.getByText("Old trip")).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkFilter") }));
  await fireEvent.press(ui.getByText(t("tkStandWorking")));
  await waitFor(() => expect(ui.getByText(t("filterNone"))).toBeVisible());
  await ui.unmount();
});

test("finished ones: a search that matches only them shows them, and a list with none says so", async () => {
  const ui = await render(list(four, api(), { loadEnded: async () => {} }));
  await fireEvent.press(ui.getByRole("tab", tab(t("tkErrands"), 1)));
  // Other lists have finished ones; whether this one does is known once they are read.
  await fireEvent.press(ui.getByText(t("tkClosed")));
  expect(await ui.findByText(t("tkNoneClosed"))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("searchTasks") }));
  await fireEvent.changeText(ui.getByLabelText(t("searchTasks")), "old");
  await waitFor(() => expect(ui.getByText("Old trip")).toBeVisible());
  expect(ui.queryByText(t("filterNone"))).toBeNull();
  await ui.unmount();
});

test("a new entry starts as what the open list holds", async () => {
  const create = jest.fn();
  const ui = await render(list(four, api(), { create }));
  await fireEvent.press(ui.getByRole("button", { name: t("tkAdd") }));
  await fireEvent.press(ui.getByRole("tab", tab(t("tkErrands"), 1)));
  await fireEvent.press(ui.getByRole("button", { name: t("tkAdd") }));
  expect(create.mock.calls).toEqual([["task"], ["errand"]]);
  await ui.unmount();
});

test("a core from before the lists still shows every task in one of them", async () => {
  const old = (id: string, more: Partial<Task>) => {
    const { list: _list, view: _view, ...rest } = task(id, more);
    return rest as Task;
  };
  const ui = await render(
    list([old("Worked", { assignee: agent.id }), old("Milk", { kind: "errand" }), old("Call", { kind: "commitment" })]),
  );
  expect(ui.getByText("Worked")).toBeVisible();
  await fireEvent.press(ui.getByRole("tab", tab(t("tkErrands"), 1)));
  expect(ui.getByText("Milk")).toBeVisible();
  await fireEvent.press(ui.getByRole("tab", tab(t("tasksCommitments"), 1)));
  expect(ui.getByText("Call")).toBeVisible();
  await ui.unmount();
});

test("turning an idea into a task asks what to do and who, and starts nothing before that", async () => {
  const actions = api();
  const idea = task("Idea", { list: "ideas" });
  const ui = await render(list([idea], actions));
  await fireEvent.press(ui.getByRole("tab", tab(t("tkIdeas"), 1)));
  await fireEvent.press(ui.getByRole("button", { name: t("tkConvert") }));
  await fireEvent.press(ui.getByText("Nova"));
  expect(actions.start).not.toHaveBeenCalled();
  await fireEvent.changeText(ui.getByLabelText(t("tkBrief")), " Find three places ");
  const buttons = ui.getAllByRole("button", { name: t("tkConvert") });
  await fireEvent.press(buttons[buttons.length - 1] as never);
  expect(actions.start).toHaveBeenCalledWith(idea, { assignee: agent.id, description: "Find three places" });
  await ui.unmount();
});

test("the lists go tasks, commitments, ideas and errands", async () => {
  const ui = await render(list(four));
  const names = [t("tasksTasks"), t("tasksCommitments"), t("tkIdeas"), t("tkErrands")];
  const shown = ui.getAllByText(/ \d+$/).map((item) => String(item.props.children).replace(/ \d+$/, ""));
  expect(shown.filter((name) => names.includes(name))).toEqual(names);
  await ui.unmount();
});

test("an idea says its project and when it was saved, and opens the chat about it", async () => {
  const talk = jest.fn();
  const idea = task("Idea", { list: "ideas", project_id: "acme", created_at: new Date().toISOString() });
  const data = { ...emptyWorkspace, agents: [agent], tasks: [idea], projects: [{ id: "acme", name: "Acme" }] };
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <TasksPage
        openDeleted={jest.fn()}
        data={data as never}
        actions={api() as never}
        open={jest.fn()}
        create={jest.fn()}
        openThread={jest.fn()}
        talk={talk}
      />
    </SafeAreaProvider>,
  );
  await fireEvent.press(ui.getByRole("tab", tab(t("tkIdeas"), 1)));
  expect(ui.getByText("Acme")).toBeVisible();
  expect(ui.getByText(`· ${t("tkCreatedOn", { when: t("today").toLowerCase() })}`)).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkTalkNamed", { title: "Idea" }) }));
  expect(talk).toHaveBeenCalledWith(expect.objectContaining({ about_task: "Idea" }));
  await ui.unmount();
});

test("an idea is scheduled as a reminder, or for an agent to start on a day", async () => {
  const actions = api({ update: jest.fn(async () => task("Idea")) });
  const idea = task("Idea", { list: "ideas", description: "Find three places" });
  const ui = await render(list([idea], actions));
  await fireEvent.press(ui.getByRole("tab", tab(t("tkIdeas"), 1)));
  const plan = () => fireEvent.press(ui.getByRole("button", { name: t("tkScheduleNamed", { title: "Idea" }) }));
  await plan();
  await fireEvent.press(ui.getByText(t("tkRemindMe")));
  await fireEvent.press(await ui.findByText(t("tomorrow")));
  await fireEvent.press(ui.getByRole("button", { name: t("save") }));
  await waitFor(() => expect(actions.update).toHaveBeenCalledWith("Idea", { remind_at: expect.stringMatching(/Z$/) }));
  expect(actions.start).not.toHaveBeenCalled();

  await plan();
  await fireEvent.press(ui.getByText(t("tkStartThatDay")));
  await fireEvent.press(await ui.findByText(t("tomorrow")));
  await fireEvent.press(ui.getByRole("button", { name: t("save") }));
  await fireEvent.press(await ui.findByText("Nova"));
  const buttons = ui.getAllByRole("button", { name: t("tkSchedule") });
  await fireEvent.press(buttons[buttons.length - 1] as never);
  expect(actions.start).toHaveBeenCalledWith(idea, {
    assignee: agent.id,
    start_at: expect.stringMatching(/Z$/),
  });
  await ui.unmount();
});

test("dropping an idea from its slid row can be taken back", async () => {
  const actions = api();
  const idea = task("Idea", { list: "ideas" });
  const ui = await render(list([idea], actions));
  await fireEvent.press(ui.getByRole("tab", tab(t("tkIdeas"), 1)));
  await fireEvent.press(ui.getByRole("button", { name: t("tkDrop"), includeHiddenElements: true }));
  expect(actions.close).toHaveBeenLastCalledWith(idea, "dropped");
  await fireEvent.press(await ui.findByText(t("undo")));
  expect(actions.close).toHaveBeenLastCalledWith(idea, "open");
  expect(ui.queryByText(t("undo"))).toBeNull();
  await ui.unmount();
});

test("a proposal that only keeps an idea is saved without choosing an agent", async () => {
  const actions = api();
  const proposal = task("Idea", { list: "ideas", proposed: true, proposal_intent: "capture" });
  const ui = await render(list([proposal], actions));
  await fireEvent.press(ui.getByRole("tab", tab(t("tkIdeas"), 1)));
  await fireEvent.press(ui.getByRole("button", { name: t("tkKeep") }));
  expect(ui.getByText(t("tkKeepsOnly"))).toBeVisible();
  const buttons = ui.getAllByRole("button", { name: t("tkKeep") });
  await fireEvent.press(buttons[buttons.length - 1] as never);
  expect(actions.start).toHaveBeenCalledWith(proposal, {});
  await ui.unmount();
});

test("a kept task shows its stages and where it stands, with no field to edit", async () => {
  const actions = api({
    detail: jest.fn(async () => ({
      events: [],
      comments: [],
      sessions: [],
      stages: [
        { id: "s1", title: "Look for flights", state: "done", updated_at: AT, done_at: AT, evidence: [] },
        { id: "s2", title: "Compare prices", state: "doing", updated_at: AT, evidence: [] },
      ],
    })),
  });
  const ui = await render(page(task("Trip", { summary: "Comparing flights" }), actions));
  await waitFor(() => expect(ui.getByText("Look for flights")).toBeVisible());
  expect(ui.getByLabelText(`Compare prices, ${t("tkStageDoing")}`)).toBeVisible();
  expect(ui.getByText("Comparing flights")).toBeVisible();
  expect(ui.queryByLabelText(`${t("tkEdit")}: ${t("tkTitle")}`)).toBeNull();
  await ui.unmount();
});

test("its box opens the chat about it: a new one first, then the same with what was last said", async () => {
  const talk = jest.fn();
  const box = { name: t("tkReply", { name: "Nova" }) };
  const ui = await render(page(task("Trip"), api(), jest.fn(), jest.fn(), { talk }));
  await fireEvent.press(ui.getByRole("button", box));
  expect(talk).toHaveBeenLastCalledWith(expect.objectContaining({ about_task: "Trip", agent_ids: [agent.id] }));
  expect(isNewChat(talk.mock.calls[0]?.[0].id)).toBe(true);
  const made = { id: "th_trip", about_task: "Trip", created_at: AT, preview: "Only direct ones, then." } as Thread;
  const other = { id: "th_other", about_task: "Prices", created_at: AT, preview: "Not here" } as Thread;
  await ui.rerender(page(task("Trip"), api(), jest.fn(), jest.fn(), { talk, threads: [other, made] }));
  expect(ui.getByText(made.preview)).toBeVisible();
  await fireEvent.press(ui.getByRole("button", box));
  expect(talk).toHaveBeenLastCalledWith(made);
  await ui.unmount();
});

test("a stopped task says so and goes on from its page; its menu opens the work", async () => {
  const actions = api();
  const openWork = jest.fn();
  const ui = await render(page(task("Trip", { view: "paused", paused_at: AT }), actions, jest.fn(), openWork));
  await fireEvent.press(ui.getByRole("button", { name: t("tkGoOn") }));
  expect(actions.pause).toHaveBeenCalledWith("Trip", false);
  await fireEvent.press(ui.getByRole("button", { name: t("tkMore") }));
  await fireEvent.press(ui.getByText(t("tkSeeWork")));
  expect(openWork).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

test("the work is a log to read: the newest first, older on request, nothing to write or answer", async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      entries: [{ id: "e2", at: "2026-10-18T11:00:00Z", kind: "stage", by: agent.id, text: "Compare", state: "done" }],
      next: "cur",
    })
    .mockResolvedValueOnce({
      entries: [{ id: "e1", at: AT, kind: "said", by: agent.id, text: "I start with the flights" }],
    });
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <TaskWorkPage
        task={task("Trip")}
        data={{ ...emptyWorkspace, agents: [agent] }}
        back={jest.fn()}
        load={load}
        take={jest.fn()}
        openThread={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  await waitFor(() => expect(ui.getByText("Compare")).toBeVisible());
  expect(ui.getByText(t("tkWorkStageDone"))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkOlder") }));
  await waitFor(() => expect(ui.getByText("I start with the flights")).toBeVisible());
  expect(load).toHaveBeenLastCalledWith("Trip", "cur");
  expect(ui.getByText("Compare")).toBeVisible();
  expect(ui.queryByRole("button", { name: t("tkOlder") })).toBeNull();
  await ui.unmount();
});

test("a question is answered on its card, in the chat that asked it", async () => {
  const openThread = jest.fn();
  const waiting = [
    {
      kind: "question",
      text: "Table or workshop?",
      at: AT,
      input: "inp_1",
      thread: "th_work",
      options: ["Table", "Workshop"],
    },
  ];
  const actions = api({
    detail: jest.fn(async () => ({ events: [], comments: [], sessions: [], stages: [], waiting })),
  });
  const asking = task("Catalog", { view: "waiting", awaits_owner: true, assignee: "agt_1" });
  const ui = await render(page(asking, actions, openThread));
  expect(await ui.findByText("Table or workshop?")).toBeVisible();
  expect(ui.getByText("Table · Workshop")).toBeVisible();
  expect(ui.queryByRole("button", { name: t("tkAnswer", { name: "Nova" }) })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("tkOpenItsChat") }));
  expect(openThread).toHaveBeenLastCalledWith("th_work");
  await ui.unmount();
});

test("an agent that waits is answered from the task, and its foot writes to who works it", async () => {
  const openThread = jest.fn();
  const waiting = [{ kind: "hold", text: "Say when you are there", at: AT, thread: "th_work", agent: "agt_kai" }];
  const primary_session = { id: "th_work", agent_ids: ["agt_kai"] };
  const actions = api({
    detail: jest.fn(async () => ({ events: [], comments: [], sessions: [], stages: [], waiting, primary_session })),
  });
  const kai = { id: "agt_kai", name: "Kai" } as Workspace["agents"][number];
  const item = task("Publish", { view: "waiting", awaits_owner: true, assignee: "agt_kai" });
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <TaskDetailPage
        task={item}
        data={{ ...emptyWorkspace, agents: [agent, kai] }}
        actions={actions as never}
        back={jest.fn()}
        openThread={openThread}
        talk={jest.fn()}
        openWork={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  await fireEvent.changeText(await ui.findByPlaceholderText(t("tkWriteTo", { name: "Kai" })), "I am here");
  await fireEvent.press(ui.getByRole("button", { name: t("send") }));
  expect(actions.tell).toHaveBeenCalledWith("th_work", "I am here");
  await fireEvent.press(ui.getByRole("button", { name: t("tkWriteTo", { name: "Kai" }) }));
  expect(openThread).toHaveBeenLastCalledWith("th_work");
  expect(ui.getByRole("button", { name: t("tkReply", { name: "Nova" }) })).toBeVisible();
  await ui.unmount();
});

test("an approval is only answered on its card, in the task's chat", async () => {
  const waiting = [{ kind: "card", text: "Delete the old photos?", at: AT, input: "inp_1" }];
  const actions = api({
    detail: jest.fn(async () => ({ events: [], comments: [], sessions: [], stages: [], waiting })),
  });
  const ui = await render(page(task("Photos", { view: "waiting", awaits_owner: true }), actions));
  expect(await ui.findByText("Delete the old photos?")).toBeVisible();
  expect(ui.queryByRole("button", { name: t("tkAnswer", { name: "Nova" }) })).toBeNull();
  expect(ui.getByRole("button", { name: t("tkOpenItsChat") })).toBeVisible();
  await ui.unmount();
});

const asked = task("A quote", {
  list: "commitments",
  kind: "commitment",
  view: "waiting",
  awaits_owner: true,
  owed_by: "owner",
  person_id: "p1",
  person_name: "Alex",
});
const theirs = {
  id: "th_alex",
  kind: "loose",
  title: "Alex",
  agent_ids: [],
  updated_at: AT,
  channel: { id: "wa", conversation: "c1", person_id: "p1" },
} as unknown as Thread;
const acme = { id: "acme", name: "Acme" } as Workspace["projects"][number];
const nilo = { id: "nilo", name: "Nilo", project_id: "acme" } as Workspace["agents"][number];
const giving = { ...emptyWorkspace, agents: [agent, nilo], projects: [acme], threads: [theirs], tasks: [asked] };

test("what a person asked is given to an agent of a project, or answered in their chat", async () => {
  const actions = api();
  const openThread = jest.fn();
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <TaskDetailPage
        task={asked}
        data={giving}
        actions={actions as never}
        back={jest.fn()}
        openThread={openThread}
        talk={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  expect(ui.getByText(t("tkRequestHead", { name: "Alex" }))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkWriteTo", { name: "Alex" }) }));
  expect(openThread).toHaveBeenCalledWith("th_alex");
  await fireEvent.press(ui.getByRole("button", { name: t("tkConvert") }));
  expect(ui.queryByText("Nilo")).toBeNull();
  // The sheet's own row: the page has one too, further down.
  await fireEvent.press(ui.getAllByText(t("tkProject"))[0] as never);
  await fireEvent.press(ui.getByText("Acme"));
  await fireEvent.changeText(await ui.findByLabelText(t("tkBrief")), "Send the quote");
  await fireEvent.press(ui.getByText("Nilo"));
  await fireEvent.press(ui.getAllByRole("button", { name: t("tkConvert") }).at(-1) as never);
  await waitFor(() =>
    expect(actions.start).toHaveBeenCalledWith(asked, {
      assignee: "nilo",
      project: "acme",
      description: "Send the quote",
    }),
  );
  await ui.unmount();
});

test("its row in Commitments offers the same", async () => {
  const openThread = jest.fn();
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <TasksPage
        openDeleted={jest.fn()}
        data={giving}
        actions={api() as never}
        open={jest.fn()}
        create={jest.fn()}
        openThread={openThread}
      />
    </SafeAreaProvider>,
  );
  await fireEvent.press(ui.getByRole("tab", tab(t("tasksCommitments"), 1)));
  expect(ui.getByText(t("tkAskedBy", { name: "Alex" }))).toBeVisible();
  expect(ui.getByRole("button", { name: t("tkConvert") })).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkWriteTo", { name: "Alex" }) }));
  expect(openThread).toHaveBeenCalledWith("th_alex");
  await ui.unmount();
});

test("a task that no longer waits is let go on; what asked for it opens where it did", async () => {
  const item = task("Visits", { view: "waiting", awaits_owner: true, assignee: "agt_nova" });
  const actions = api({
    detail: jest.fn(async () => ({
      events: [],
      comments: [],
      sessions: [],
      stages: [],
      waiting: [{ kind: "hold", text: "I need your session on Acme.", at: AT, thread: "th_routine" }],
    })),
    update: jest.fn(async () => ({ ...item, awaits_owner: false })),
  });
  const openThread = jest.fn();
  const ui = await render(page(item, actions, openThread));
  await waitFor(() => expect(ui.getByText("I need your session on Acme.")).toBeVisible());
  await fireEvent.press(ui.getByRole("button", { name: t("tkSeeWhere") }));
  expect(openThread).toHaveBeenCalledWith("th_routine");
  await fireEvent.press(ui.getByRole("button", { name: t("tkNotWaiting") }));
  expect(actions.update).toHaveBeenCalledWith("Visits", { awaits_owner: false });
  await ui.unmount();
});

test("a wait a routine left opens the chat of who works the task, not the routine's", async () => {
  const item = task("Visits", { view: "waiting", awaits_owner: true, assignee: "agt_nova" });
  const actions = api({
    detail: jest.fn(async () => ({
      events: [],
      comments: [],
      sessions: [],
      stages: [],
      primary_session: { id: "th_work", kind: "loose", agent_ids: ["agt_nova"] } as never,
      waiting: [{ kind: "hold", text: "I need your session on Acme.", at: AT, thread: "th_routine" }],
    })),
  });
  const openThread = jest.fn();
  const ui = await render(page(item, actions, openThread));
  await fireEvent.press(await ui.findByRole("button", { name: t("tkOpenChatWith", { name: "Nova" }) }));
  expect(openThread).toHaveBeenCalledWith("th_work");
  expect(ui.queryByRole("button", { name: t("tkSeeWhere") })).toBeNull();
  await ui.unmount();
});
