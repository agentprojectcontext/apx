import { fireEvent, render } from "@testing-library/react-native";
import type { Task } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import type { Message } from "../src/protocol";
import { TaskChips } from "../src/tasks/TaskChips";
import { ChatMessage } from "../src/ui/ChatMessage";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));

const step = (call_id: string, task?: string) => ({
  type: "tool" as const,
  call_id,
  tool: "task_get",
  title: "Read a task",
  status: "ok" as const,
  ...(task ? { task } : {}),
});
const task = (id: string, title: string, patch: Partial<Task> = {}) =>
  ({ id, title, state: "open", kind: "task", list: "tasks", view: "working", ...patch }) as Task;

test("an answer shows the tasks it worked with, once each, with where they stand; a tap opens one", async () => {
  const openTask = jest.fn();
  const message = {
    id: "m1",
    thread_id: "home",
    seq: 1,
    author: { kind: "agent", id: "roby" },
    parts: [step("a", "t1"), step("b"), step("c", "t2"), step("d", "t1"), step("e", "gone")],
    created_at: "2026-11-09T10:00:00Z",
  } as unknown as Message;
  const ui = await render(
    <ChatMessage
      message={message}
      agents={[]}
      respond={jest.fn()}
      tasks={[task("t1", "Renew the catalog"), task("t2", "Plan the fair", { view: "waiting" })]}
      openTask={openTask}
    />,
  );
  expect(ui.getAllByText("Renew the catalog")).toHaveLength(1);
  expect(ui.getByRole("button", { name: `Plan the fair, ${t("tkAtWaiting")}` })).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: `Renew the catalog, ${t("tkAtWorking")}` }));
  expect(openTask).toHaveBeenCalledWith("t1");
  await ui.unmount();
});

test("an answer that went through many tasks shows three, and the rest on a tap", async () => {
  const ids = ["t1", "t2", "t3", "t4", "t5"];
  const ui = await render(<TaskChips ids={ids} tasks={ids.map((id) => task(id, `Task ${id}`))} open={jest.fn()} />);
  expect(ui.queryByText("Task t4")).toBeNull();
  await fireEvent.press(ui.getByText(t("tkAtMore", { n: 2 })));
  expect(ui.getByText("Task t5")).toBeVisible();
  await ui.unmount();
});

test("an answer shows the owner's words it handed to a task, word for word and once", async () => {
  const passed = { ...step("a", "t1"), tool: "task_update", passed: "The workshop one, WITHOUT the logo" };
  const message = {
    id: "m2",
    thread_id: "home",
    seq: 1,
    author: { kind: "agent", id: "roby" },
    parts: [passed, { ...passed, call_id: "b" }, { type: "text", text: "Done." }],
    created_at: "2026-11-09T10:00:00Z",
  } as unknown as Message;
  const ui = await render(<ChatMessage message={message} agents={[]} respond={jest.fn()} />);
  expect(ui.getByText(t("tkPassed"))).toBeVisible();
  expect(ui.getAllByText("“The workshop one, WITHOUT the logo”")).toHaveLength(1);
  await ui.unmount();
});

test("a task named in a message opens on a tap", async () => {
  const openTask = jest.fn();
  const message = {
    id: "m3",
    thread_id: "home",
    seq: 1,
    author: { kind: "agent", id: "roby" },
    parts: [{ type: "text", text: "- Vera finished the task [Order samples](apx:tasks/task_0a1b)." }],
    created_at: "2026-11-09T10:00:00Z",
  } as unknown as Message;
  const ui = await render(<ChatMessage message={message} agents={[]} respond={jest.fn()} openTask={openTask} />);
  await fireEvent.press(ui.getByRole("link", { name: "Order samples" }));
  expect(openTask).toHaveBeenCalledWith("task_0a1b");
  await ui.unmount();
});
