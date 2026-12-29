import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { type DictationWords, nativeDictation } from "../modules/apx-dictation";
import { ChatScreen } from "../src/ChatScreen";
import { useThread } from "../src/hooks/useThread";
import { emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";

const mockHear = new Set<(value: DictationWords) => void>();
jest.mock("../modules/apx-dictation", () => ({
  nativeDictation: {
    start: jest.fn(async () => "started"),
    stop: jest.fn(async () => {}),
    cancel: jest.fn(async () => {}),
    addListener: (_event: string, listener: (value: DictationWords) => void) => {
      mockHear.add(listener);
      return { remove: () => mockHear.delete(listener) };
    },
  },
}));
jest.mock("expo-audio", () => ({ requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })) }));
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("../src/hooks/useThread");

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
if (!nativeDictation) throw Error("No test recognizer");
const native = jest.mocked(nativeDictation);
let threads = 0;

async function mount({ online = true, working = false } = {}) {
  const call = jest.fn(async (_method: string) => ({}));
  const send = jest.fn(async (..._args: unknown[]) => undefined);
  const thread = {
    id: `test-thread-${++threads}`,
    kind: "agent",
    title: "Acme",
    agent_ids: ["nilo"],
    state: working ? "working" : "idle",
    preview: "",
    unread: 0,
    updated_at: "2026-12-23T10:00:00Z",
  } as Thread;
  jest.mocked(useThread).mockReturnValue({
    thread,
    messages: [],
    online,
    state: thread.state,
    send,
    client: { call, on: () => () => undefined },
  } as never);
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen
        {...({
          creds: { url: "http://x", token: "t", device: "d" },
          base: thread,
          data: { ...emptyWorkspace, agents: [{ id: "nilo", name: "Nilo" }] },
          onBack: jest.fn(),
        } as never as Parameters<typeof ChatScreen>[0])}
      />
    </SafeAreaProvider>,
  );
  const press = async (name: string) => await fireEvent.press(ui.getByRole("button", { name }));
  const start = async () => {
    await press(t("dictate"));
    await waitFor(() => expect(ui.getByRole("button", { name: t("stopRecording") })).toBeVisible());
    const session = native.start.mock.calls.at(-1)?.[0];
    if (!session) throw Error("No dictation started");
    return session;
  };
  return {
    ui,
    press,
    start,
    audioCalls: () =>
      call.mock.calls.filter(([m]) => m === "media.upload" || m === "media.transcribe" || m === "media.listen"),
    sent: () => send.mock.calls.map(([text, files]) => [text, files]),
  };
}

const hear = (session: number, state: DictationWords["state"], text = "") =>
  act(async () => {
    for (const listener of mockHear) listener({ session, state, text });
  });

test("preview appears while speaking and gets revised; stop leaves the final text in the existing draft", async () => {
  const { ui, press, start, audioCalls, sent } = await mount();
  await fireEvent.changeText(ui.getByLabelText(t("message")), "Nota:");
  const session = await start();
  await hear(session, "partial", "comprar peras");
  await waitFor(() => expect(ui.getByText("Nota: comprar peras")).toBeVisible());
  await hear(session, "partial", "comprar pan");
  await waitFor(() => expect(ui.getByText("Nota: comprar pan")).toBeVisible());
  await press(t("stopRecording"));
  expect(native.stop).toHaveBeenLastCalledWith(session);
  expect(ui.getByText(t("transcribing"))).toBeVisible();
  await hear(session, "final", "comprar pan.");
  expect(ui.getByDisplayValue("Nota: comprar pan.")).toBeVisible();
  expect(audioCalls()).toEqual([]);
  expect(sent()).toEqual([]);
  await ui.unmount();
});

test.each([false, true])("send waits for final words and sends no audio (after stop: %s)", async (afterStop) => {
  const { ui, press, start, audioCalls, sent } = await mount({ working: true });
  const session = await start();
  await hear(session, "partial", "comprar peras");
  if (afterStop) await press(t("stopRecording"));
  await press(t("send"));
  await press(t("send"));
  expect(sent()).toEqual([]);
  await hear(session, "final", "comprar pan");
  await hear(session, "final", "no repetir");
  expect(sent()).toEqual([["comprar pan", []]]);
  expect(audioCalls()).toEqual([]);
  await ui.unmount();
});

test("works with the server offline and ignores finals from old sessions", async () => {
  const { ui, press, start, audioCalls, sent } = await mount({ online: false });
  const first = await start();
  await hear(first, "final");
  const second = await start();
  await hear(first, "final", "del anterior");
  await hear(second, "partial", "sin conexión");
  await waitFor(() => expect(ui.getByText("sin conexión")).toBeVisible());
  expect(ui.getByRole("button", { name: t("send") })).toBeDisabled();
  await press(t("stopRecording"));
  await hear(second, "final", "Sin conexión.");
  expect(ui.getByDisplayValue("Sin conexión.")).toBeVisible();
  expect(audioCalls()).toEqual([]);
  expect(sent()).toEqual([]);
  await ui.unmount();
});

test("an unavailable local engine does not fall back to uploading audio", async () => {
  const { ui, press, audioCalls, sent } = await mount();
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  native.start.mockResolvedValueOnce("unavailable");
  try {
    await press(t("dictate"));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(t("dictate"), t("dictationUnavailable")));
    expect(ui.getByLabelText(t("message"))).toBeVisible();
    expect(sent()).toEqual([]);
    expect(audioCalls()).toEqual([]);
  } finally {
    alert.mockRestore();
    await ui.unmount();
  }
});
