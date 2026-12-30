import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { Alert, AppState, type AppStateStatus, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { type DictationWords, nativeDictation } from "../modules/apx-dictation";
import { ChatScreen } from "../src/ChatScreen";
import { useDictation } from "../src/chat/useDictation";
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
  const call = jest.fn(async (_method: string, _params: unknown): Promise<unknown> => ({}));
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
    client: { call, withSignal: () => ({ call }), on: () => () => undefined },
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
    call,
    audioCalls: () =>
      call.mock.calls.filter(([m]) => m === "media.upload" || m === "media.transcribe" || m === "media.listen"),
    sent: () => send.mock.calls.map(([text, files]) => [text, files]),
  };
}

const hear = (session: number, state: "speech" | "preview" | "piece" | "end", data = "") =>
  act(async () => {
    for (const listener of mockHear) listener({ session, state, data });
  });

describe("local Android dictation", () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, "OS", "android");
    native.hasTiny = true;
  });
  afterEach(() => {
    delete native.hasTiny;
  });
  const emit = (session: number, state: "local" | "piece" | "end", text: string, data = "") =>
    act(async () => {
      for (const listener of mockHear) {
        listener(state === "local" ? { session, state, text } : { session, state, data, text });
      }
    });

  test.each([true, false])("no audio leaves the phone in local mode, online=%s", async (online) => {
    const { ui, audioCalls, sent, start, press } = await mount({ online });
    await fireEvent.changeText(ui.getByLabelText(t("message")), "Nota:");
    if (online) await fireEvent(ui.getByRole("button", { name: t("dictate") }), "longPress");
    else await start();
    const id = native.start.mock.calls.at(-1)?.[0];
    if (!id) throw Error("Did not start locally");
    await emit(id, "local", "uno");
    await emit(id, "piece", "Uno.", "a");
    await press(online ? t("send") : t("stopRecording"));
    await emit(id, "end", "Dos.", "b");
    expect(ui.getByDisplayValue("Nota: Uno. Dos.")).toBeVisible();
    expect(audioCalls()).toEqual([]);
    expect(sent()).toEqual([]);
    await ui.unmount();
  });

  test("an incomplete local guess never takes visible words away", async () => {
    const { ui, start, press } = await mount({ online: false });
    const id = await start();
    await emit(id, "local", "uno dos");
    await waitFor(() => expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^uno dos$/));
    await emit(id, "local", "uno");
    expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^uno dos$/);
    await press(t("stopRecording"));
    await emit(id, "end", "Uno.");
    expect(ui.getByDisplayValue("Uno.")).toBeVisible();
    await ui.unmount();
  });

  test("one correction per WAV, a later failure retains both segments as a draft", async () => {
    const { ui, call, start, press, audioCalls, sent } = await mount();
    const id = await start();
    const first = pending();
    call.mockReturnValueOnce(first.promise).mockRejectedValueOnce(Error("offline"));
    await emit(id, "local", "uno");
    expect(audioCalls()).toEqual([]);
    await emit(id, "piece", "Uno", "a");
    await emit(id, "local", "y dos");
    await act(async () => first.resolve({ text: "Uno," }));
    await waitFor(() => expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^Uno, y dos$/));
    await press(t("send"));
    await emit(id, "end", "y dos.", "b");
    expect(ui.getByDisplayValue("Uno, y dos.")).toBeVisible();
    expect(audioCalls().map(([name, args]) => [name, args])).toEqual(
      ["a", "b"].map((data) => ["media.transcribe", expect.objectContaining({ data })]),
    );
    expect(sent()).toEqual([]);
    await ui.unmount();
  });

  test("a missing server answer cannot replace an edit or send the fallback", async () => {
    const { ui, call, start, press, sent } = await mount();
    const id = await start();
    const last = pending();
    call.mockReturnValueOnce(last.promise);
    await press(t("send"));
    jest.useFakeTimers();
    try {
      await emit(id, "end", "Texto local", "a");
      await act(async () => jest.advanceTimersByTime(5001));
      await fireEvent.changeText(ui.getByDisplayValue("Texto local"), "Mi edición");
      await act(async () => last.resolve({ text: "Late" }));
      expect(ui.getByDisplayValue("Mi edición")).toBeVisible();
      expect(sent()).toEqual([]);
    } finally {
      jest.useRealTimers();
      await ui.unmount();
    }
  });

  test("leaving the chat cancels the local recognizer and ignores a late correction", async () => {
    const { ui, call, start, sent } = await mount();
    const id = await start();
    const first = pending();
    call.mockReturnValueOnce(first.promise);
    await emit(id, "piece", "Uno", "a");
    await ui.unmount();
    expect(native.cancel).toHaveBeenCalledWith(id);
    await act(async () => first.resolve({ text: "Late" }));
    expect(sent()).toEqual([]);
  });
});

function pending() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("Android previews from APX, corrects a pause and keeps all new words gray until stop", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const { ui, press, start, call, audioCalls, sent } = await mount();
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
  expect(ui.getByLabelText(t("dictationListening"))).toHaveStyle({
    position: "absolute",
    end: 0,
    width: 6,
    height: 6,
    backgroundColor: themes.dark.danger,
  });
  const first = pending();
  const last = pending();
  call
    .mockResolvedValueOnce({ live: true, text: "comprar peras" })
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ live: true, text: "y queso" })
    .mockReturnValueOnce(last.promise);
  await hear(session, "preview", "A");
  await waitFor(() => expect(ui.getByText("Nota: comprar peras")).toHaveStyle(editor));
  expect(audioCalls()[0]).toEqual(["media.listen", { data: "A", mime: "audio/wav" }]);
  await hear(session, "piece", "B");
  await hear(session, "preview", "C");
  await waitFor(() => expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^comprar peras y queso$/));
  await act(async () => first.resolve({ text: "comprar pan" }));
  await waitFor(() => expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^comprar pan y queso$/));
  expect(ui.getByTestId("dictation-live")).toHaveStyle({ color: themes.dark.fgMuted });
  expect(ui.getByTestId("dictation-typing")).toBeVisible();
  await press(t("stopRecording"));
  expect(ui.queryByTestId("dictation-typing")).toBeNull();
  expect(native.stop).toHaveBeenLastCalledWith(session);
  expect(ui.queryByLabelText(t("dictationListening"))).toBeNull();
  const loading = ui.getByRole("button", { name: t("transcribing"), busy: true });
  expect(loading).toBeDisabled();
  expect(ui.queryByRole("button", { name: t("dictate") })).toBeNull();
  expect(ui.getByRole("button", { name: t("send") })).toBeEnabled();
  await hear(session, "end", "D");
  expect(loading).toBeVisible();
  expect(ui.getByTestId("dictation-live")).toHaveTextContent(/^comprar pan y queso$/);
  await act(async () => last.resolve({ text: "y queso." }));
  expect(ui.getByDisplayValue("Nota: comprar pan y queso.")).toHaveStyle(editor);
  expect(audioCalls().map(([method]) => method)).toEqual([
    "media.listen",
    "media.transcribe",
    "media.listen",
    "media.transcribe",
  ]);
  expect(audioCalls()[3]?.[1]).toEqual({ data: "D", mime: "audio/wav", thread: expect.stringMatching(/^test-thread/) });
  expect(sent()).toEqual([]);
  await ui.unmount();
});

test("speech shows three inline dots before words, a completed pause clears them, and resuming brings them back", async () => {
  const { ui, start, call, audioCalls, press } = await mount();
  const session = await start();
  const dots = () => ui.queryByTestId("dictation-typing");
  expect(dots()).toBeNull();
  await hear(session, "speech");
  expect(dots()).toBeVisible();
  expect(dots()?.children).toHaveLength(3);
  expect(audioCalls()).toEqual([]);
  call.mockResolvedValueOnce({ text: "Hola." }).mockResolvedValueOnce({ text: "Otra frase." });
  await hear(session, "piece", "one");
  await waitFor(() => expect(ui.getByTestId("dictation-live")).toHaveTextContent("Hola."));
  expect(dots()).toBeNull();
  expect(ui.getByLabelText(t("dictationListening"))).toBeVisible();
  await hear(session, "speech");
  expect(dots()).toBeVisible();
  expect(dots()?.parent).toBe(ui.getByTestId("dictation-live").parent);
  await press(t("stopRecording"));
  expect(dots()).toBeNull();
  await hear(session, "end", "two");
  expect(ui.getByDisplayValue("Hola. Otra frase.")).toBeVisible();
  expect(ui.getByRole("button", { name: t("dictate") })).toBeEnabled();
  await ui.unmount();
});

test.each([false, true])("send waits for final APX words exactly once (after stop: %s)", async (afterStop) => {
  const { ui, start, press, call, sent } = await mount({ working: true });
  const session = await start();
  const final = pending();
  call.mockResolvedValueOnce({ live: true, text: "comprar peras" }).mockReturnValueOnce(final.promise);
  await hear(session, "preview", "A");
  if (afterStop) await press(t("stopRecording"));
  await press(t("send"));
  await press(t("send"));
  await hear(session, "end", "B");
  expect(sent()).toEqual([]);
  await act(async () => final.resolve({ text: "comprar pan" }));
  await hear(session, "end", "B");
  expect(sent()).toEqual([["comprar pan", []]]);
  await ui.unmount();
});

test("an offline Android never opens the microphone or asks for a language pack", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { ui, press, audioCalls } = await mount({ online: false });
  await press(t("dictate"));
  expect(alert).toHaveBeenCalledWith(t("dictate"), t("dictationOffline"));
  expect(native.start).not.toHaveBeenCalled();
  expect(audioCalls()).toEqual([]);
  await ui.unmount();
});

test.each(["empty", "rejected"])("an %s final keeps the draft for review and never auto-sends", async (reason) => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { ui, press, start, call, sent } = await mount();
  const session = await start();
  call.mockResolvedValueOnce({ live: true, text: "Una frase" });
  if (reason === "empty") call.mockResolvedValueOnce({ text: "" });
  else call.mockRejectedValueOnce(Error("offline"));
  await hear(session, "preview", "A");
  await press(t("send"));
  await hear(session, "end", "B");
  expect(ui.getByDisplayValue("Una frase")).toBeVisible();
  expect(sent()).toEqual([]);
  await ui.unmount();
});

test("only one live request, stale results cannot replace a final or enter a new recording", async () => {
  const { ui, start, call, audioCalls } = await mount();
  const session = await start();
  const late = pending();
  call.mockReturnValueOnce(late.promise).mockResolvedValueOnce({ text: "Listo." });
  await hear(session, "preview", "A");
  await hear(session, "preview", "B");
  expect(audioCalls()).toHaveLength(1);
  await hear(session, "piece", "C");
  await act(async () => late.resolve({ live: true, text: "Viejo" }));
  await hear(session, "end");
  expect(ui.getByDisplayValue("Listo.")).toBeVisible();
  const next = await start();
  await hear(session, "end", "D");
  await hear(next, "end");
  expect(audioCalls()).toHaveLength(2);
  expect(ui.getByDisplayValue("Listo.")).toBeVisible();
  await ui.unmount();
});

test("iOS still accepts on-device text without audio RPCs", async () => {
  const { ui, start, audioCalls } = await mount();
  const session = await start();
  await act(async () => {
    for (const listener of mockHear) listener({ session, state: "final", text: "Listo." });
  });
  expect(ui.getByDisplayValue("Listo.")).toBeVisible();
  expect(audioCalls()).toEqual([]);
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
  const hook = await renderHook(() => useDictation("chat", {} as never, true, "chat", deliver));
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

test("a microphone failure sends no audio", async () => {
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
