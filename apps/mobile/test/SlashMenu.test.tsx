// "/" in the phone's composer: what it offers, and what a pick does.
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { useThread } from "../src/hooks/useThread";
import { type Agent, emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("../src/hooks/useThread");
jest.mock("../src/chat/useVoiceNote", () => ({ useVoiceNote: () => ({ state: "idle", seconds: 0 }) }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const data = { ...emptyWorkspace, agents: [{ id: "nilo", name: "Nilo" }] as Agent[] };

async function open({ id, state = "idle", engine }: { id: string; state?: string; engine?: string }) {
  const call = jest.fn(async (method: string) =>
    method === "skills.list"
      ? {
          skills: [
            { name: "release-notes", description: "Writes what changed" },
            { name: "old-one", description: "Turned off", on: false },
          ],
        }
      : { compacted: true },
  );
  const send = jest.fn(async () => {});
  const stop = jest.fn(async () => {});
  const onNewChat = jest.fn();
  const thread = {
    id,
    kind: "agent",
    title: "Prices",
    agent_ids: ["nilo"],
    project_id: "p",
    state,
    preview: "",
    unread: 0,
    updated_at: "2026-12-26T10:00:00Z",
    ...(engine ? { engine } : {}),
  } as Thread;
  jest.mocked(useThread).mockReturnValue({
    thread,
    messages: [],
    online: true,
    state,
    send,
    stop,
    client: { call, on: () => () => undefined },
  } as never);
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen
        {...({
          creds: { url: "http://x", token: "t", device: "d" },
          base: thread,
          data,
          onBack: jest.fn(),
          onNewChat,
        } as never as Parameters<typeof ChatScreen>[0])}
      />
    </SafeAreaProvider>,
  );
  const write = (text: string) => fireEvent.changeText(ui.getByLabelText(t("message")), text);
  return { ui, call, send, stop, onNewChat, write };
}

test("/ lists the commands and the skills that are on, and a skill waits in the field for its words", async () => {
  const { ui, call, write } = await open({ id: "s1" });
  await write("/");
  expect(call).toHaveBeenCalledWith("skills.list", { project: "p" });
  await waitFor(() => expect(ui.getByRole("button", { name: "/release-notes" })).toBeVisible());
  for (const name of ["/new", "/compact", "/model"]) expect(ui.getByRole("button", { name })).toBeVisible();
  expect(ui.queryByRole("button", { name: "/old-one" })).toBeNull();
  // Nothing to stop while the agent rests, and no page here for these two.
  for (const name of ["/stop", "/usage", "/skills"]) expect(ui.queryByRole("button", { name })).toBeNull();
  await write("/rel");
  expect(ui.queryByRole("button", { name: "/new" })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: "/release-notes" }));
  expect(ui.getByLabelText(t("message")).props.value).toBe("/release-notes ");
  expect(ui.queryByRole("button", { name: "/release-notes" })).toBeNull();
  await ui.unmount();
});

test("a tapped command runs at once and leaves the field empty", async () => {
  const { ui, call, send, onNewChat, write } = await open({ id: "s2" });
  await write("/comp");
  await fireEvent.press(ui.getByRole("button", { name: "/compact" }));
  expect(call).toHaveBeenCalledWith("threads.compact", { thread: "s2" });
  expect(ui.getByLabelText(t("message")).props.value).toBe("");
  await write("/");
  await fireEvent.press(ui.getByRole("button", { name: "/new" }));
  expect(onNewChat).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a command written whole runs instead of being sent, and a skill with its words is sent", async () => {
  const { ui, send, stop, write } = await open({ id: "s3", state: "working" });
  await write("/stop");
  await fireEvent.press(ui.getByRole("button", { name: t("send") }));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await write("/release-notes for today");
  await fireEvent.press(ui.getByRole("button", { name: t("send") }));
  expect(send).toHaveBeenCalledWith("/release-notes for today", [], expect.anything());
  await ui.unmount();
});

test("an engine's own session offers neither skills nor a summary", async () => {
  const { ui, call, write } = await open({ id: "s4", engine: "codex" });
  await write("/");
  expect(ui.getByRole("button", { name: "/model" })).toBeVisible();
  expect(ui.queryByRole("button", { name: "/compact" })).toBeNull();
  expect(call).not.toHaveBeenCalledWith("skills.list", expect.anything());
  await ui.unmount();
});
