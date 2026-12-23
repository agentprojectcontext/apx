// The phone's Tasks: its two halves, a task an agent keeps, and the log of its work.
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { emptyWorkspace, type Task, type Workspace } from "../src/hooks/useWorkspace";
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
  say: jest.fn(async (_task: string, _text: string, _key: string) => {}),
  start: jest.fn(async () => task("one")),
  ...more,
});
const list = (tasks: Task[], actions = api()) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TasksPage
      openDeleted={jest.fn()}
      data={{ ...emptyWorkspace, agents: [agent], tasks }}
      actions={actions as never}
      open={jest.fn()}
      create={jest.fn()}
      openThread={jest.fn()}
    />
  </SafeAreaProvider>
);
const page = (item: Task, actions = api(), openThread = jest.fn(), openWork = jest.fn()) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TaskDetailPage
      task={item}
      data={{ ...emptyWorkspace, agents: [agent] }}
      actions={actions as never}
      back={jest.fn()}
      openThread={openThread}
      openWork={openWork}
    />
  </SafeAreaProvider>
);

test("tasks and to-dos are apart, and the to-dos keep ideas, errands and commitments", async () => {
  const ui = await render(
    list([
      task("Trip", { summary: "Comparing flights", view: "waiting" }),
      task("Idea", { list: "ideas" }),
      task("Milk", { list: "errands", kind: "errand" }),
      task("Call", { list: "commitments", kind: "commitment" }),
    ]),
  );
  expect(ui.getByText(/Comparing flights/)).toBeVisible();
  expect(ui.getByText(new RegExp(t("tkAwaitsYou")))).toBeVisible();
  expect(ui.queryByText("Milk")).toBeNull();
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkPending")} · 3` }));
  for (const title of ["Idea", "Milk", "Call"]) expect(ui.getByText(title)).toBeVisible();
  expect(ui.queryByText("Trip")).toBeNull();
  await fireEvent.press(ui.getByRole("tab", { name: t("tkErrands") }));
  expect(ui.getByText("Milk")).toBeVisible();
  expect(ui.queryByText("Idea")).toBeNull();
  await ui.unmount();
});

test("a core from before the lists still shows every task in one of the halves", async () => {
  const old = (id: string, more: Partial<Task>) => {
    const { list: _list, view: _view, ...rest } = task(id, more);
    return rest as Task;
  };
  const ui = await render(
    list([old("Worked", { assignee: agent.id }), old("Milk", { kind: "errand" }), old("Call", { kind: "commitment" })]),
  );
  expect(ui.getByText("Worked")).toBeVisible();
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkPending")} · 2` }));
  expect(ui.getByText("Milk")).toBeVisible();
  expect(ui.getByText("Call")).toBeVisible();
  await ui.unmount();
});

test("turning an idea into a task asks what to do and who, and starts nothing before that", async () => {
  const actions = api();
  const idea = task("Idea", { list: "ideas" });
  const ui = await render(list([idea], actions));
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkPending")} · 1` }));
  await fireEvent.press(ui.getByRole("button", { name: t("tkConvert") }));
  await fireEvent.press(ui.getByText("Nova"));
  expect(actions.start).not.toHaveBeenCalled();
  await fireEvent.changeText(ui.getByLabelText(t("tkBrief")), " Find three places ");
  const buttons = ui.getAllByRole("button", { name: t("tkConvert") });
  await fireEvent.press(buttons[buttons.length - 1] as never);
  expect(actions.start).toHaveBeenCalledWith(idea, { assignee: agent.id, description: "Find three places" });
  await ui.unmount();
});

test("a proposal that only keeps an idea is saved without choosing an agent", async () => {
  const actions = api();
  const proposal = task("Idea", { list: "ideas", proposed: true, proposal_intent: "capture" });
  const ui = await render(list([proposal], actions));
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkPending")} · 1` }));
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

test("writing about the task goes to Home, and a retry after a failure reuses the key", async () => {
  jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});
  const actions = api();
  actions.say.mockRejectedValueOnce(new Error("offline"));
  const openThread = jest.fn();
  const ui = await render(page(task("Trip"), actions, openThread));
  const box = ui.getByLabelText(t("tkReply", { name: "Nova" }));
  await fireEvent.changeText(box, "Only direct flights");
  await fireEvent.press(ui.getByRole("button", { name: t("send") }));
  expect(openThread).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: t("send") }));
  await waitFor(() => expect(openThread).toHaveBeenCalledWith("home"));
  expect(actions.say.mock.calls[0]).toEqual(actions.say.mock.calls[1]);
  expect(actions.say.mock.calls[0]?.slice(0, 2)).toEqual(["Trip", "Only direct flights"]);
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
      <TaskWorkPage task={task("Trip")} data={{ ...emptyWorkspace, agents: [agent] }} back={jest.fn()} load={load} />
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
