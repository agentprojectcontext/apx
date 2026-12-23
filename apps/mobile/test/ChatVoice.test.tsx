import { act, render } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { credentials, transport } from "./transport.test-support";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
jest.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  useAudioRecorder: () => ({}),
  useAudioRecorderState: () => ({ durationMillis: 0 }),
}));
jest.mock("../modules/apx-voice", () => ({ hasNativeVoice: true, nativeVoice: { startCall: jest.fn() } }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };

test("a chat dictates to its agent and leaves calling to the bar", async () => {
  const { threads, agents } = inboxFixtures();
  const thread = threads.find((item) => item.id === "home") as Thread;
  const net = transport();
  net.responses["threads.get"] = { thread, messages: [], runs: [] };
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen
        creds={credentials}
        onUnpair={jest.fn()}
        base={thread}
        data={{ ...emptyWorkspace, threads, agents }}
        onBack={jest.fn()}
        onSwitch={jest.fn()}
        onNewChat={jest.fn()}
        make={jest.fn()}
        onMade={jest.fn()}
      />
    </SafeAreaProvider>,
  );
  await act(async () => {});
  expect(ui.getByRole("button", { name: t("chatOptions") })).toBeVisible();
  expect(ui.getByRole("button", { name: t("voiceNote") })).toBeVisible();
  for (const agent of agents)
    expect(ui.queryByRole("button", { name: t("voiceCall", { name: agent.name }) })).toBeNull();
  await ui.unmount();
  net.restore();
});
