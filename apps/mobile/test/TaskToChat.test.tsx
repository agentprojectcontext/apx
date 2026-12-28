// A task's chat is written in from the phone however the task stands; an earlier one leads to the one that goes on, and
// a loose one finds the way back (DECISIONS.md#d-355).
import { fireEvent, render } from "@testing-library/react-native";
import * as Crypto from "expo-crypto";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { takeToChat } from "../src/hooks/taskChat";
import { useThread } from "../src/hooks/useThread";
import { emptyWorkspace, type Task, type Thread, type Workspace } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { type ApxClient, ApxError } from "../src/protocol";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-crypto", () => ({ randomUUID: jest.fn() }));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("../src/hooks/useThread");
jest.mock("../src/chat/useVoiceNote", () => ({ useVoiceNote: () => ({ state: "idle" }) }));
jest.mock("../src/ui/ChatComposer", () => {
  const { Text } = jest.requireActual("react-native");
  return { ChatComposer: ({ hint }: { hint?: string }) => <Text>{hint ?? "composer"}</Text> };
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

const detail = (primary_session?: Thread) => ({
  loadTask: async () => ({ events: [], comments: [], sessions: [], stages: [], primary_session }),
});
const worker = chat("th_work", { task_id: "task_1", owner_writes: false });

test("the chat of who works it has the box, stopped, delivered or ended too, and says what the words do", async () => {
  const name = "Vera";
  for (const [more, hint] of [
    [{}, t("tkWriteTo", { name })],
    [{ paused_at: AT, view: "paused" }, t("tkWriteResume", { name })],
    [{ status: "review" }, t("tkWriteRework", { name })],
    [{ state: "done", view: "closed" }, t("tkWriteAsk", { name })],
  ] as const) {
    const item = task({ assignee: "vera", ...more } as Partial<Task>);
    const ui = await openChat(worker, data([item], [worker]), detail(worker));
    expect(ui.getByText(hint)).toBeVisible();
    await ui.unmount();
  }
});

test("its header says who it is with and which task, and leads back to it", async () => {
  const onBack = jest.fn();
  const ui = await openChat(worker, data([task({ assignee: "vera" })], [worker]), { ...detail(worker), onBack });
  expect(ui.getByText("Vera")).toBeVisible();
  expect(ui.getByText("Renew the catalog")).toBeVisible();
  expect(ui.queryByRole("button", { name: t("newChat") })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("tkSeeTask") }));
  expect(onBack).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

test("an earlier part of the work is read, and leads to the chat that goes on", async () => {
  const onOpenRun = jest.fn();
  const old = chat("th_old", { task_id: "task_1", owner_writes: false, created_at: "2026-12-20T10:00:00Z" });
  const ui = await openChat(old, data([task({ assignee: "vera" })], [old, worker]), { ...detail(worker), onOpenRun });
  expect(await ui.findByText(t("tkEarlierChat"))).toBeVisible();
  expect(ui.queryByText(t("tkWriteTo", { name: "Vera" }))).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("tkEarlierChatNow", { name: "Vera" }) }));
  expect(onOpenRun).toHaveBeenCalledWith("th_work");
  await ui.unmount();
});

test("a loose chat of the owner's has its box and the way back to the task", async () => {
  const onOpenTask = jest.fn();
  const mine = chat("th_mine", { from_task: "task_1", promoted_from: "th_work", owner_writes: true });
  const item = task({ paused_at: AT });
  const own = await openChat(mine, data([item]), { onOpenTask });
  expect(own.getByText("composer")).toBeVisible();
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
