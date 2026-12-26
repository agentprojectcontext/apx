// A voice note in a chat: its words go to the field and leave no file; sent before that, the audio goes at once.
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { useThread } from "../src/hooks/useThread";
import { emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";

const mockRecorder = {
  uri: "file:///note.m4a",
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(),
  stop: jest.fn(async () => {}),
};
jest.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => mockRecorder,
  useAudioRecorderState: () => ({ durationMillis: 3000 }),
}));
jest.mock("expo-file-system", () => ({
  File: class {
    async base64() {
      return "AAAA";
    }
  },
}));
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("../src/hooks/useThread");

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const thread = {
  id: "th",
  kind: "agent",
  title: "Acme",
  agent_ids: ["nilo"],
  state: "idle",
  preview: "",
  unread: 0,
  updated_at: "2026-12-23T10:00:00Z",
} as Thread;

/** A chat where the transcript comes when `hear` is called; without words, nothing could transcribe it. */
async function mount(state: "idle" | "working" = "idle") {
  let hear: (words?: string) => void = () => {};
  const call = jest.fn((method: string, _params?: unknown): Promise<unknown> => {
    if (method === "media.upload") return Promise.resolve({ media: { id: "audio_1" } });
    if (method === "media.transcribe")
      return new Promise((ok, no) => {
        hear = (words) => (words === undefined ? no(new Error("no transcriber")) : ok({ text: words }));
      });
    return Promise.resolve({});
  });
  const send = jest.fn(async (..._args: unknown[]) => undefined);
  jest.mocked(useThread).mockReturnValue({
    thread: { ...thread, state },
    messages: [],
    online: true,
    state,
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
  await press(t("voiceNote"));
  await waitFor(() => expect(ui.getByRole("button", { name: t("stopRecording") })).toBeVisible());
  const calls = (method: string) => call.mock.calls.filter(([m]) => m === method).map(([, params]) => params);
  return {
    ui,
    press,
    calls,
    sent: () => send.mock.calls.map(([text, files]) => [text, files]),
    hear: (words?: string) => act(async () => hear(words)),
  };
}

test("stopping says it is being processed, then leaves the words in the field and no audio", async () => {
  const { ui, press, calls, sent, hear } = await mount();
  await press(t("stopRecording"));
  await waitFor(() => expect(ui.getByText(t("transcribing"))).toBeVisible());
  await waitFor(() => expect(calls("media.transcribe")).toEqual([{ data: "AAAA", mime: "audio/mp4", thread: "th" }]));
  await hear(" comprar pan ");
  await waitFor(() => expect(ui.getByDisplayValue("comprar pan")).toBeVisible());
  expect(calls("media.upload")).toEqual([]);
  expect(sent()).toEqual([]);
  await press(t("send"));
  await waitFor(() => expect(sent()).toEqual([["comprar pan", []]]));
  await ui.unmount();
});

test.each(["recording", "processing"])("sent while %s, the audio itself goes at once", async (when) => {
  const { ui, press, calls, sent, hear } = await mount(when === "recording" ? "working" : "idle");
  if (when === "processing") {
    await press(t("stopRecording"));
    await waitFor(() => expect(calls("media.transcribe")).toHaveLength(1));
  }
  await press(t("sendAudio"));
  await waitFor(() => expect(sent()).toEqual([[t("voiceNote"), ["audio_1"]]]));
  expect(calls("media.upload")).toHaveLength(1);
  // Its words, coming late, are not left in the field.
  if (when === "processing") await hear("comprar pan");
  expect(ui.queryByDisplayValue("comprar pan")).toBeNull();
  await ui.unmount();
});

test("what nothing could transcribe is not lost: it stays attached", async () => {
  const { ui, press, calls, sent, hear } = await mount();
  await press(t("stopRecording"));
  await waitFor(() => expect(calls("media.transcribe")).toHaveLength(1));
  await hear();
  await waitFor(() => expect(calls("media.upload")).toHaveLength(1));
  await press(t("send"));
  await waitFor(() => expect(sent()).toEqual([[t("attachedOnly"), ["audio_1"]]]));
  await ui.unmount();
});
