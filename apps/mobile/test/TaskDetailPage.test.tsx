import { act, fireEvent, render } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { emptyWorkspace, type Task } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { TaskDetailPage } from "../src/pages/TaskDetailPage";
import type { TaskComment } from "../src/tasks/comments";
import type { TaskActions } from "../src/tasks/TaskMenu";
import { deferred } from "./transport.test-support";

// Answers drawn here may hold cards with pictures; the native media library is not in tests.
jest.mock("../src/chat/mediaFiles", () => ({}));

const task: Task = {
  id: "tsk_one",
  title: "Review",
  description: "Read changes",
  kind: "task",
  priority: "normal",
  status: "todo",
  state: "open",
  awaits_owner: false,
  thread_id: "thr_task",
  activity_at: "2026-10-18T10:00:00Z",
};
const detail = (comments: TaskComment[] = []) => ({ events: [], comments, sessions: [] });
const actions = () => ({
  detail: jest.fn(async (_id: string) => detail()),
  update: jest.fn(async () => task),
  close: jest.fn(async () => task),
  remove: jest.fn(async () => {}),
  pause: jest.fn(async () => task),
  work: jest.fn(async () => ({ entries: [] })),
  tell: jest.fn(async () => {}),
  toChat: jest.fn(),
  start: jest.fn(async () => task),
});
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const view = (selected: Task | undefined, api: TaskActions, back = jest.fn(), openThread = jest.fn()) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TaskDetailPage
      task={selected}
      data={emptyWorkspace}
      actions={api}
      back={back}
      openThread={openThread}
      talk={jest.fn()}
    />
  </SafeAreaProvider>
);

test("contact updates are read-only text, separate from owner instructions and comments", async () => {
  const api = actions();
  api.detail.mockImplementation(async () => ({
    ...detail(),
    contact_updates: [
      { at: "2026-10-18T10:00:00Z", summary: "Revised delivery", details: "Tuesday. @owner <script>inert</script>" },
    ],
  }));
  const ui = await render(view(task, api));
  expect(ui.getByText(t("tkContactUpdates"))).toBeVisible();
  expect(ui.getByText("Revised delivery\nTuesday. @owner <script>inert</script>")).toBeVisible();
  expect(ui.queryByText(t("tkAsked"))).toBeNull();
  expect(api.update).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a missing task shows the deleted state and keeps back navigation available", async () => {
  const api = actions();
  const back = jest.fn();
  const ui = await render(view(undefined, api, back));
  expect(ui.getByText(t("tkGone"))).toBeVisible();
  expect(api.detail).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(back).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

test("closing manually without a session does not invent a result or promise that work has started", async () => {
  const ui = await render(view({ ...task, state: "done" }, actions()));
  expect(ui.getByText(t("tkNoSession"))).toBeVisible();
  expect(ui.getByText(t("tkResultEmpty"))).toBeVisible();
  expect(ui.queryByRole("button", { name: t("tkMainSession") })).toBeNull();
  expect(ui.queryByText(t("tkWorkNone"))).toBeNull();
  await ui.unmount();
});

test("title editing trims a changed value and cancelling an edit sends no update", async () => {
  const api = actions();
  const ui = await render(view(task, api));
  await fireEvent.press(ui.getByLabelText(`${t("tkEdit")}: ${t("tkTitle")}`));
  expect(ui.getByRole("button", { name: t("save") })).toBeDisabled();
  await fireEvent.changeText(ui.getByLabelText(t("tkTitle")), "  Updated review  ");
  await fireEvent.press(ui.getByRole("button", { name: t("save") }));
  expect(api.update).toHaveBeenCalledWith(task.id, { title: "Updated review" });
  await fireEvent.press(ui.getByLabelText(`${t("tkEdit")}: ${t("tkTitle")}`));
  await fireEvent.changeText(ui.getByLabelText(t("tkTitle")), "Do not save");
  await fireEvent.press(ui.getByRole("button", { name: t("cancel") }));
  expect(api.update).toHaveBeenCalledTimes(1);
  expect(ui.getByText(task.title)).toBeVisible();
  await ui.unmount();
});

test("the task shows its goal, which the owner can change, and the agent's plan", async () => {
  const api = actions();
  const planned = { ...task, goal: "The review is merged", plan: "- [x] Read the diff\n- [~] Leave comments" };
  const ui = await render(view(planned, api));
  expect(ui.getByText("The review is merged")).toBeVisible();
  expect(ui.getByLabelText(t("tkPlan"))).toBeVisible();
  expect(ui.getByText(t("planDone", { done: 1, count: 2 }))).toBeVisible();
  expect(ui.getByText("Leave comments")).toBeVisible();
  await fireEvent.press(ui.getByLabelText(`${t("tkEdit")}: ${t("tkGoal")}`));
  await fireEvent.changeText(ui.getByLabelText(t("tkGoal")), "  The review is merged\n and released ");
  await fireEvent.press(ui.getByRole("button", { name: t("save") }));
  expect(api.update).toHaveBeenCalledWith(task.id, { goal: "The review is merged and released" });
  await ui.unmount();
});

test("the task keeps the original owner's request visible before expanding later additions", async () => {
  const asked = ["one", "two", "three", "four"].map((text, i) => ({
    text: `Words ${text}`,
    at: `2026-11-0${i + 1}T10:00:00Z`,
    by: "nobody_known",
  }));
  const ui = await render(view({ ...task, asked }, actions()));
  expect(ui.getByText(t("tkAsked"))).toBeVisible();
  expect(ui.getByText("Words one")).toBeVisible();
  expect(ui.queryByText("Words four")).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("tkAskedAll", { n: 4 }) }));
  expect(ui.getByText("Words four")).toBeVisible();
  expect(ui.getByText("Words one")).toBeVisible();
  await ui.unmount();
});

test("the main session replaces comment writing and the result opens its session", async () => {
  const api = actions();
  const openThread = jest.fn();
  const load: TaskActions["detail"] = async () => ({
    ...detail(),
    primary_session: {
      id: "thr_primary",
      preview: "The review is complete",
      kind: "task",
      title: "Review",
      agent_ids: ["agent_one"],
      state: "idle",
      unread: 0,
      updated_at: "2026-10-18T10:00:00Z",
    },
    result: { text: "The review is complete", thread_id: "thr_primary", message_id: "msg_result" },
  });
  const ui = await render(view({ ...task, state: "done" }, { ...api, detail: load }, jest.fn(), openThread));
  expect(ui.queryByLabelText(t("tkComment"))).toBeNull();
  expect(ui.queryByRole("button", { name: t("send") })).toBeNull();
  expect(ui.getByText("The review is complete")).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkMainSession") }));
  expect(ui.queryByRole("button", { name: t("tkResultSession") })).toBeNull();
  expect(ui.queryByRole("button", { name: t("tkWork") })).toBeNull();
  expect(openThread.mock.calls).toEqual([["thr_primary"]]);
  await ui.unmount();
});

test("editing the summary preserves literal source words and their original chat", async () => {
  const api = actions();
  const openThread = jest.fn();
  const words = "  My exact request\nunchanged  ";
  const asked = [
    { text: words, at: "2026-10-18T10:00:00Z", by: "agent_one", thread_id: "thr_source", message_id: "msg_source" },
  ];
  const ui = await render(view({ ...task, asked }, api, jest.fn(), openThread));
  expect(ui.getByText(words, { exact: true })).toBeVisible();
  await fireEvent.press(ui.getByLabelText(`${t("tkEdit")}: ${t("tkSummary")}`));
  await fireEvent.changeText(ui.getByLabelText(t("tkSummary")), "New editable context");
  await fireEvent.press(ui.getByRole("button", { name: t("save") }));
  expect(api.update).toHaveBeenCalledWith(task.id, { description: "New editable context" });
  expect(ui.getByText(words, { exact: true })).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("tkSourceChat") }));
  expect(openThread).toHaveBeenCalledWith("thr_source", "msg_source");
  await ui.unmount();
});

test("an older task detail response cannot replace the comments of the task now on screen", async () => {
  const api = actions();
  const older = deferred<ReturnType<typeof detail>>();
  const comment = (text: string): TaskComment => ({ id: "comment_one", by: "owner", text, at: "2026-10-18T10:00:00Z" });
  api.detail.mockImplementation(async (id: string) =>
    id === task.id ? older.promise : detail([comment("Current task comment")]),
  );
  const ui = await render(view(task, api));
  await ui.rerender(view({ ...task, id: "tsk_two", title: "Second task" }, api));
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkEarlierComments")} · 1` }));
  expect(ui.getByText("Current task comment")).toBeVisible();
  await act(async () => older.resolve(detail([comment("Previous task comment")])));
  expect(ui.getByText("Current task comment")).toBeVisible();
  expect(ui.queryByText("Previous task comment")).toBeNull();
  await ui.unmount();
});

test("switching tasks hides previous comments while the new detail is loading", async () => {
  const api = actions();
  const pending = deferred<ReturnType<typeof detail>>();
  api.detail.mockResolvedValue(
    detail([{ id: "comment_old", by: "owner", text: "Previous comment", at: "2026-10-18T10:00:00Z" }]),
  );
  const ui = await render(view(task, api));
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkEarlierComments")} · 1` }));
  expect(ui.getByText("Previous comment")).toBeVisible();
  api.detail.mockReturnValue(pending.promise);
  await ui.rerender(view({ ...task, id: "tsk_two", title: "Second task" }, api));
  expect(ui.queryByText("Previous comment")).toBeNull();
  await act(async () => pending.resolve(detail()));
  expect(ui.queryByText("Previous comment")).toBeNull();
  await ui.unmount();
});

test("a stale same-task refresh cannot replace a newer detail response", async () => {
  const api = actions();
  const pending = deferred<ReturnType<typeof detail>>();
  api.detail.mockReturnValueOnce(pending.promise);
  const ui = await render(view(task, api));
  api.detail.mockResolvedValue(
    detail([{ id: "comment_new", by: "owner", text: "Latest comment", at: "2026-10-18T11:00:00Z" }]),
  );
  await ui.rerender(view({ ...task, activity_at: "2026-10-18T11:00:00Z" }, api));
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkEarlierComments")} · 1` }));
  expect(ui.getByText("Latest comment")).toBeVisible();
  await act(async () => pending.resolve(detail()));
  expect(ui.getByText("Latest comment")).toBeVisible();
  await ui.unmount();
});

test("a failed same-task refresh preserves the comments already displayed", async () => {
  const api = actions();
  api.detail.mockResolvedValue(
    detail([{ id: "comment_saved", by: "owner", text: "Saved comment", at: "2026-10-18T10:00:00Z" }]),
  );
  const ui = await render(view(task, api));
  await fireEvent.press(ui.getByRole("tab", { name: `${t("tkEarlierComments")} · 1` }));
  api.detail.mockRejectedValue(new Error("Core offline"));
  await ui.rerender(view({ ...task, activity_at: "2026-10-18T11:00:00Z" }, api));
  expect(ui.getByText("Saved comment")).toBeVisible();
  await ui.unmount();
});
