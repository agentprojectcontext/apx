import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { Alert, AppState, type AppStateStatus, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { type DictationWords, nativeDictation } from "../modules/apx-dictation";
import { ChatScreen } from "../src/ChatScreen";
import { useLocalDictation } from "../src/chat/useLocalDictation";
import { useThread } from "../src/hooks/useThread";
import { emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { themes } from "../src/ui/theme";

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
jest.mock("expo-audio", () => ({
  getRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
}));
const initialState = AppState.currentState;
beforeEach(() => {
  AppState.currentState = "active";
  jest.clearAllMocks();
});
afterEach(() => {
  AppState.currentState = initialState;
  jest.restoreAllMocks();
});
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
  const editor = {
    color: themes.dark.fg,
    fontSize: 16,
    lineHeight: 24,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 8,
  };
  expect(ui.getByLabelText(t("message"))).toHaveStyle(editor);
  await fireEvent.changeText(ui.getByLabelText(t("message")), "Nota:");
  const session = await start();
  expect(ui.queryByText(t("dictationListening"))).toBeNull();
  const indicator = ui.getByLabelText(t("dictationListening"));
  expect(indicator).toBeVisible();
  expect(indicator).toHaveStyle({
    position: "absolute",
    end: 0,
    width: 6,
    height: 6,
    backgroundColor: themes.dark.danger,
  });
  await hear(session, "partial", "comprar peras");
  await waitFor(() => expect(ui.getByText("Nota: comprar peras")).toBeVisible());
  expect(ui.getByText("Nota: comprar peras")).toHaveStyle(editor);
  expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^comprar peras$/);
  expect(ui.getByTestId("dictation-live")).toHaveStyle({ color: themes.dark.fgMuted });
  await hear(session, "partial", "comprar pan");
  await waitFor(() => expect(ui.getByText("Nota: comprar pan")).toBeVisible());
  await press(t("stopRecording"));
  expect(native.stop).toHaveBeenLastCalledWith(session);
  expect(ui.queryByLabelText(t("dictationListening"))).toBeNull();
  expect(ui.getByLabelText(t("transcribing"))).toBeVisible();
  expect(ui.getByLabelText(t("transcribing"))).not.toHaveStyle({ backgroundColor: themes.dark.danger });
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

test("even a final-only Android phrase starts gray, then settles without recoloring the next phrase", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const { ui, start } = await mount();
  const first = await start();
  await hear(first, "final", "Una frase.");
  expect(ui.getByTestId("dictation-live")).toHaveStyle({ color: themes.dark.fgMuted });
  expect(ui.getByTestId("dictation-live")).toHaveTextContent("Una frase.");
  await waitFor(() => expect(ui.queryByTestId("dictation-live")).toBeNull(), { timeout: 2000 });
  const second = native.start.mock.calls.at(-1)?.[0];
  if (!second) throw Error("No second phrase");
  await hear(second, "partial", "Y otra");
  await waitFor(() => expect(ui.getByText("Una frase. Y otra")).toHaveStyle({ color: themes.dark.fg }));
  expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^Y otra$/);
  expect(ui.getByTestId("dictation-live")).toHaveStyle({ color: themes.dark.fgMuted });
  await ui.unmount();
});

test.each([true, false])("Android pauses keep confirmed words until an explicit stop (send: %s)", async (send) => {
  jest.replaceProperty(Platform, "OS", "android");
  const { ui, start, press, sent, audioCalls } = await mount();
  const first = await start();
  await hear(first, "final", "Una frase.");
  const latest = () => {
    const session = native.start.mock.calls.at(-1)?.[0];
    if (!session) throw Error("No active segment");
    return session;
  };
  const second = latest();
  await hear(first, "final", "duplicado");
  await hear(second, "partial", "Y otra");
  await waitFor(() => expect(ui.getByText("Una frase. Y otra")).toBeVisible());
  await hear(second, "final", "Y otra.");
  await hear(latest(), "final");
  const last = latest();
  expect(sent()).toEqual([]);
  await press(t(send ? "send" : "stopRecording"));
  expect(native.stop).toHaveBeenCalledWith(last);
  await hear(last, "final");
  expect(native.start).toHaveBeenCalledTimes(4);
  expect(sent()).toEqual(send ? [["Una frase. Y otra.", []]] : []);
  if (!send) expect(ui.getByDisplayValue("Una frase. Y otra.")).toBeVisible();
  expect(audioCalls()).toEqual([]);
  await ui.unmount();
});

test("empty Android updates never erase words or send a recovered draft without review", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const { ui, start, press, sent } = await mount();
  const first = await start();
  await hear(first, "partial", "Una frase");
  await hear(first, "partial", "  ");
  await waitFor(() => expect(ui.getByText("Una frase")).toBeVisible());
  await hear(first, "final");
  const next = native.start.mock.calls.at(-1)?.[0];
  if (!next) throw Error("No second phrase");
  await hear(next, "partial", "y otra");
  await waitFor(() => expect(ui.getByText("Una frase y otra")).toBeVisible());
  await press(t("send"));
  await hear(next, "final", "y otra más.");
  expect(ui.getByDisplayValue("Una frase y otra más.")).toBeVisible();
  expect(sent()).toEqual([]);
  await ui.unmount();
});

test("Android keeps earlier phrases in the draft if the next recognizer fails", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { ui, start, sent } = await mount();
  const first = await start();
  native.start.mockResolvedValueOnce("unavailable");
  await hear(first, "final", "Una frase.");
  expect(ui.getByDisplayValue("Una frase.")).toBeVisible();
  expect(sent()).toEqual([]);
  await ui.unmount();
});

test("a granted microphone starts without opening the Android permissions activity again", async () => {
  const { ui, start } = await mount();
  await start();
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  await ui.unmount();
});

test("the permission prompt may pause the chat; a real background transition still stops the mic", async () => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, "addEventListener").mockImplementation((event, listener) => {
    if (event === "change") listeners.add(listener);
    return { remove: () => listeners.delete(listener) } as never;
  });
  const change = (status: AppStateStatus) => {
    AppState.currentState = status;
    for (const listener of listeners) listener(status);
  };
  type Permission = Awaited<ReturnType<typeof getRecordingPermissionsAsync>>;
  jest.mocked(getRecordingPermissionsAsync).mockResolvedValueOnce({ granted: false, canAskAgain: true } as Permission);
  jest.mocked(requestRecordingPermissionsAsync).mockImplementationOnce(async () => {
    change("background");
    return { granted: true } as Permission;
  });
  const deliver = jest.fn();
  const hook = await renderHook(() => useLocalDictation("chat", deliver));
  await act(async () => {
    void hook.result.current.start();
  });
  expect(requestRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(native.start).not.toHaveBeenCalled();
  await act(async () => change("active"));
  expect(native.start).toHaveBeenCalledTimes(1);
  await act(async () => change("background"));
  expect(native.cancel).toHaveBeenCalledWith(native.start.mock.calls[0]?.[0]);
  expect(hook.result.current.state).toBe("idle");
  expect(deliver).not.toHaveBeenCalled();
  await hook.unmount();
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
