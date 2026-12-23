// The task the next message is about, set from its page: it goes with that one message, and comes back if it did not go.
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { writeAbout } from "../src/chat/about";
import { emptyWorkspace, type Task, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { credentials, deferred, transport } from "./transport.test-support";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
jest.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  useAudioRecorder: () => ({}),
  useAudioRecorderState: () => ({ durationMillis: 0 }),
}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const fair = { id: "task_2", title: "Plan the fair", state: "open", kind: "task" } as Task;
const catalog = { id: "task_1", title: "Renew the catalog", state: "open", kind: "task" } as Task;

test("a message says which task it is about once, and one that failed keeps it", async () => {
  const { threads, agents } = inboxFixtures();
  const thread = threads.find((item) => item.id === "home") as Thread;
  const net = transport();
  net.responses["threads.get"] = { thread, messages: [], runs: [] };
  net.responses["threads.send"] = ({ text }: Record<string, unknown>) => ({
    message: {
      id: `m_${String(text)}`,
      thread_id: "home",
      seq: 1,
      author: { kind: "user" },
      parts: [{ type: "text", text }],
      created_at: "2026-11-09T10:00:00Z",
    },
  });
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen
        creds={credentials}
        onUnpair={jest.fn()}
        base={thread}
        data={{ ...emptyWorkspace, threads, agents, tasks: [catalog, fair] }}
        onBack={jest.fn()}
        onSwitch={jest.fn()}
        onNewChat={jest.fn()}
        make={jest.fn()}
        onMade={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  await act(async () => {});
  const drop = { name: t("tkAboutDrop", { name: catalog.title }) };
  const write = async (words: string) => {
    await fireEvent.changeText(ui.getByLabelText(t("message")), words);
    await fireEvent.press(ui.getByRole("button", { name: t("send") }));
  };
  const sent = () => net.calls.filter((call) => call.method === "threads.send").map((call) => call.params.about_task);

  await act(async () => writeAbout("home", catalog.id));
  expect(ui.getByText(catalog.title)).toBeVisible();
  await fireEvent.press(ui.getByRole("button", drop));
  expect(ui.queryByText(catalog.title)).toBeNull();

  await act(async () => writeAbout("home", catalog.id));
  net.faults["threads.send"] = { code: "conflict", message: "not now" };
  await write("The red one");
  await waitFor(() => expect(sent()).toEqual([catalog.id]));
  await waitFor(() => expect(ui.getByRole("button", drop)).toBeVisible());

  delete net.faults["threads.send"];
  await write("The red one");
  await waitFor(() => expect(sent()).toEqual([catalog.id, catalog.id]));
  expect(ui.queryByRole("button", drop)).toBeNull();
  await write("And the weather?");
  await waitFor(() => expect(sent()).toEqual([catalog.id, catalog.id, undefined]));

  // Another task picked while a message is failing stays: the next words are for that one.
  const refused = deferred<never>();
  net.responses["threads.send"] = () => refused.promise;
  await write("Buy milk");
  await act(async () => writeAbout("home", fair.id));
  await act(async () => refused.resolve(new Error("not now") as never));
  await waitFor(() => expect(ui.getByLabelText(t("message")).props.value).toBe("Buy milk"));
  expect(ui.getByText(fair.title)).toBeVisible();
  await act(async () => writeAbout("home", undefined));
  await ui.unmount();
  net.restore();
});
