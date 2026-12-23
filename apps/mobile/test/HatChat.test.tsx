// The open chat's hat: its pill, the sheet it opens and what a pick sends.
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ChatScreen } from "../src/ChatScreen";
import { useThread } from "../src/hooks/useThread";
import { type Agent, emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("../src/hooks/useThread");
// The box to write in needs the microphone.
jest.mock("../src/chat/useVoiceNote", () => ({ useVoiceNote: () => ({ state: "idle" }) }));
jest.mock("../src/ui/ChatComposer", () => {
  const { Text } = jest.requireActual("react-native");
  return {
    ChatComposer: (p: { text: string; onAttach: () => void }) => (
      <Text accessibilityRole="button" accessibilityLabel="plus" onPress={p.onAttach}>
        {p.text}
      </Text>
    ),
  };
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const hats = [
  { id: "h1", name: "Edición", project_id: "p", look: { shape: "cap", color: "blue" }, is_hat: true },
  {
    id: "h2",
    name: "Ciro",
    hat_name: "Código",
    slug: "ciro",
    project_id: "p",
    look: { shape: "beret", color: "red" },
    is_hat: true,
  },
  { id: "h3", name: "Vieja", project_id: "p", look: { shape: "chef", color: "pink" } },
] as Agent[];
const data = {
  ...emptyWorkspace,
  agents: [{ id: "nilo", name: "Nilo", project_id: "p" }],
  former: hats,
  projects: [{ id: "p", name: "Acme", hats: "nilo" }],
} as typeof emptyWorkspace;
const call = jest.fn(async () => ({}));

async function open(patch: Partial<Thread>) {
  const thread = {
    id: "th",
    kind: "agent",
    title: "Precios",
    agent_ids: ["nilo"],
    project_id: "p",
    state: "idle",
    preview: "",
    unread: 0,
    updated_at: "2026-12-23T10:00:00Z",
    ...patch,
  } as Thread;
  jest.mocked(useThread).mockReturnValue({
    thread,
    messages: [],
    online: true,
    state: "idle",
    client: { call, on: () => () => undefined },
  } as never);
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatScreen
        {...({
          creds: { url: "http://x", token: "t", device: "d" },
          base: thread,
          data,
          onBack: jest.fn(),
        } as never as Parameters<typeof ChatScreen>[0])}
      />
    </SafeAreaProvider>,
  );
}
const pill = (hat: string) => t("hatLabel", { hat });

test("a chat with no hat says so, and its sheet puts on one of those that are left", async () => {
  const ui = await open({});
  await fireEvent.press(ui.getByLabelText(pill(t("hatNone"))));
  expect(ui.queryByRole("button", { name: "Vieja" })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: "Código" }));
  await waitFor(() => expect(call).toHaveBeenCalledWith("threads.hat", { thread: "th", hat: "h2" }));
  await ui.unmount();
});

test("the owner's chat on a channel with a hat on offers the others too, and says who it is", async () => {
  const ui = await open({ hat: "h1", channel: { id: "c", conversation: "1" } });
  expect(ui.getByLabelText(t("agentInHat", { name: "Nilo", hat: "Edición" }))).toBeTruthy();
  await fireEvent.press(ui.getByLabelText(pill("Edición")));
  expect(ui.getByRole("button", { name: "Código" })).toBeVisible();
  await ui.unmount();
});

test("a chat where someone besides the owner speaks offers none", async () => {
  const ui = await open({ no_hats: true });
  expect(ui.queryByLabelText(pill(t("hatNone")))).toBeNull();
  await ui.unmount();
});

test("the composer's + changes the hat too, and says which one is on", async () => {
  const ui = await open({ hat: "h1" });
  await fireEvent.press(ui.getByRole("button", { name: "plus" }));
  await fireEvent.press(ui.getByText(t("hatRow")));
  await fireEvent.press(ui.getByRole("button", { name: "Código" }));
  expect(call).toHaveBeenLastCalledWith("threads.hat", { thread: "th", hat: "h2" });
});

test("a chat not made yet names the hat in its first message", async () => {
  const ui = await open({ id: "new:nilo:p:" });
  await fireEvent.press(ui.getByRole("button", { name: "plus" }));
  await fireEvent.press(ui.getByText(t("hatRow")));
  await fireEvent.press(ui.getByRole("button", { name: "Código" }));
  expect(ui.getByText(/^@Código/)).toBeVisible();
});

test("the dot for this phone's connection is not drawn on a person's face, where their channel goes", async () => {
  const own = await open({});
  expect(own.getByTestId("connected")).toBeTruthy();
  await own.unmount();
  const contact = await open({ channel: { id: "c", conversation: "1", person_id: "p1" } });
  expect(contact.queryByTestId("connected")).toBeNull();
  await contact.unmount();
});
