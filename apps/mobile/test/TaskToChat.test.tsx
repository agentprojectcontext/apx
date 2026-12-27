// A task's work is there to look at; the owner may go on with it in a chat of theirs, and finds the way back.
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Crypto from "expo-crypto";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { takeToChat } from "../src/hooks/taskChat";
import { useThread } from "../src/hooks/useThread";
import { emptyWorkspace, type Task, type Thread, type Workspace } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { TaskDetailPage } from "../src/pages/TaskDetailPage";
import { TaskWorkPage } from "../src/pages/TaskWorkPage";
import { type ApxClient, ApxError } from "../src/protocol";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-crypto", () => ({ randomUUID: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("../src/hooks/useThread");
jest.mock("../src/chat/useVoiceNote", () => ({ useVoiceNote: () => ({ state: "idle" }) }));
jest.mock("../src/ui/ChatComposer", () => {
  const { Text } = jest.requireActual("react-native");
  return { ChatComposer: () => <Text>composer</Text> };
});

const AT = "2026-12-23T10:00:00Z";
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const task = (more: Partial<Task> = {}): Task => ({
  id: "task_1",
  title: "Renew the catalog",
  kind: "task",
  priority: "normal",
  status: "doing",
  state: "open",
  awaits_owner: false,
  thread_id: "th_talk",
  activity_at: AT,
  list: "tasks",
  view: "working",
  ...more,
});
const chat = (id: string, more: Partial<Thread> = {}): Thread => ({
  id,
  kind: "agent",
  title: "Renew the catalog",
  agent_ids: ["vera"],
  state: "idle",
  preview: "",
  unread: 0,
  created_at: AT,
  updated_at: AT,
  ...more,
});
const data = (tasks: Task[], threads: Thread[] = []) =>
  ({ ...emptyWorkspace, agents: [{ id: "vera", name: "Vera" }], tasks, threads }) as Workspace;
let keys = 0;
beforeEach(() => jest.mocked(Crypto.randomUUID).mockImplementation(() => `key-${++keys}`));

const work = (item: Task, more: { threads?: Thread[]; take?: jest.Mock; openThread?: jest.Mock } = {}) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <TaskWorkPage
      task={item}
      data={data([item], more.threads)}
      back={jest.fn()}
      load={async () => ({ entries: [{ id: "e1", at: AT, kind: "said", by: "vera", text: "14 are blurry" }] })}
      take={more.take ?? jest.fn()}
      openThread={more.openThread ?? jest.fn()}
    />
  </SafeAreaProvider>
);
const openChat = (thread: Thread, workspace: Workspace, more: object = {}) => {
  jest.mocked(useThread).mockReturnValue({
    thread,
    messages: [],
    online: true,
    state: "idle",
    client: { call: jest.fn(), on: () => () => undefined },
  } as never);
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen
        {...({
          creds: { url: "http://x", token: "t", device: "d" },
          base: thread,
          data: workspace,
          onBack: jest.fn(),
          ...more,
        } as never as Parameters<typeof ChatScreen>[0])}
      />
    </SafeAreaProvider>,
  );
};

test("under the work, the button opens the owner's chat, or says why it could not", async () => {
  const openThread = jest.fn();
  const take = jest
    .fn()
    .mockResolvedValueOnce({ ok: false, reason: "busy" })
    .mockResolvedValueOnce({ ok: true, thread: chat("th_mine") });
  const ui = await render(work(task(), { take, openThread }));
  await waitFor(() => expect(ui.getByText(t("tkTakeGoesHint"))).toBeVisible());
  await fireEvent.press(ui.getByRole("button", { name: t("tkTake") }));
  await waitFor(() => expect(ui.getByText(t("tkTakeBusy"))).toBeVisible());
  expect(openThread).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: t("tkTake") }));
  await waitFor(() => expect(openThread).toHaveBeenCalledWith("th_mine"));
  await ui.unmount();
});

test("once in a chat, the task and its work lead to the latest one, until the task goes on", async () => {
  const threads = [
    chat("th_old", { from_task: "task_1", created_at: "2026-12-20T10:00:00Z" }),
    chat("th_new", { from_task: "task_1" }),
  ];
  const stopped = task({ paused_at: AT, view: "paused" });
  const openThread = jest.fn();
  const take = jest.fn().mockResolvedValue({ ok: true, thread: chat("th_new") });
  const ui = await render(work(stopped, { threads, take, openThread }));
  await waitFor(() => expect(ui.getByText(t("tkTakeYours"))).toBeVisible());
  await fireEvent.press(ui.getByRole("button", { name: t("tkOpenChat") }));
  await waitFor(() => expect(openThread).toHaveBeenCalledWith("th_new"));
  // Worked on since: that chat does not know it, so a new one is offered.
  const since = [...threads, chat("th_work", { task_id: "task_1", updated_at: "2026-12-23T11:00:00Z" })];
  await ui.rerender(work(stopped, { threads: since, take, openThread }));
  expect(ui.getByRole("button", { name: t("tkTake") })).toBeVisible();
  await ui.rerender(work(task(), { threads, take, openThread }));
  expect(ui.getByRole("button", { name: t("tkTake") })).toBeVisible();
  await ui.unmount();

  const page = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <TaskDetailPage
        task={stopped}
        data={data([stopped], threads)}
        actions={{ detail: async () => ({ events: [], comments: [], sessions: [], stages: [] }) } as never}
        back={jest.fn()}
        openThread={openThread}
        talk={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  expect(page.getByText(t("tkStoppedChat"))).toBeVisible();
  await fireEvent.press(page.getByRole("button", { name: t("tkOpenChat") }));
  expect(openThread).toHaveBeenCalledTimes(2);
  await page.unmount();
});

test("while a task goes on, the chat where it is worked has the box", async () => {
  const ui = await openChat(chat("th_work", { task_id: "task_1", owner_writes: false }), data([task()]));
  expect(ui.getByText("composer")).toBeVisible();
  await ui.unmount();
});

test("a delivered task's work opened as a chat has the button and no box; the owner's chat has the box and the way back", async () => {
  const item = task({ status: "review" });
  const ui = await openChat(chat("th_work", { task_id: "task_1", owner_writes: false }), data([item]));
  expect(ui.getByRole("button", { name: t("tkTake") })).toBeVisible();
  expect(ui.queryByText("composer")).toBeNull();
  await ui.unmount();

  const onOpenTask = jest.fn();
  const mine = chat("th_mine", { from_task: "task_1", promoted_from: "th_work", owner_writes: true });
  const own = await openChat(mine, data([task({ paused_at: AT })]), { onOpenTask });
  expect(own.getByText("composer")).toBeVisible();
  expect(own.getByText(t("tkTakeLeft"))).toBeVisible();
  expect(own.queryByText(t("sessionCameFrom"))).toBeNull();
  await fireEvent.press(own.getByRole("button", { name: t("tkTakeFrom", { title: item.title }) }));
  expect(onOpenTask).toHaveBeenCalledWith("task_1");
  await own.unmount();
});

test("a lost answer is asked again with its key; a refusal from the core starts a new attempt", async () => {
  const call = jest.fn();
  const client = { call } as unknown as ApxClient;
  call.mockRejectedValueOnce(new Error("offline"));
  expect(await takeToChat(client, "task_k")).toEqual({ ok: false, reason: "other" });
  call.mockRejectedValueOnce(
    new ApxError({ code: "bad_request", message: "no", detail: { reason: "no_work" } } as never),
  );
  expect(await takeToChat(client, "task_k")).toEqual({ ok: false, reason: "no_work" });
  call.mockResolvedValueOnce(chat("th_mine"));
  expect((await takeToChat(client, "task_k")).ok).toBe(true);
  const used = call.mock.calls.map((c) => c[2]);
  expect(used[0]).toBe(used[1]);
  expect(used[2]).not.toBe(used[1]);
});
