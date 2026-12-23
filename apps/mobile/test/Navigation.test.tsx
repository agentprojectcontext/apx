import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { BackHandler } from "react-native";
import type { Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { WorkspaceScreen } from "../src/WorkspaceScreen";
import { credentials, transport } from "./transport.test-support";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);
// Boundaries of the phone this screen does not exercise here: the gallery, notifications, the car and the voice.
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/hooks/useNotifications", () => ({ useNotifications: jest.fn() }));
jest.mock("../src/notifications", () => ({ setViewingThread: jest.fn() }));
jest.mock("expo-video", () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
jest.mock("expo-notifications", () => ({
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  getLastNotificationResponseAsync: async () => null,
}));
const mockStored = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStored.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStored.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStored.delete(key)),
}));
// The conversation itself has tests of its own; here it is a page that names its chat and opens the sections.
jest.mock("../src/ChatScreen", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  return {
    ChatScreen: ({ base, onPlaces }: { base: { title: string }; onPlaces: () => void }) => (
      <>
        <Text>{`Conversation: ${base.title}`}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Sections from the chat" onPress={onPlaces} />
      </>
    ),
  };
});

let net: ReturnType<typeof transport>;
beforeEach(() => {
  mockStored.clear();
  const data = inboxFixtures();
  net = transport();
  Object.assign(net.responses, {
    "threads.list": { threads: data.threads },
    "projects.list": { projects: data.projects },
    "agents.list": { agents: data.agents },
    "tasks.list": { tasks: data.tasks, columns: [] },
    "routines.list": { routines: data.routines },
    "routines.runs": { runs: [] },
    "threads.read": {},
    "surfaces.list": { surfaces: [] },
  });
});
afterEach(() => net.restore());

const mount = async () => {
  const ui = await render(<WorkspaceScreen creds={credentials} onUnpair={jest.fn()} />);
  await ui.findByRole("button", { name: "Launch planning" });
  const press = (role: "button" | "tab", name: string | RegExp) =>
    act(async () => fireEvent.press(ui.getByRole(role, { name })));
  /** The bar's own tab: the lists over the chats have a Chats and a Tasks too. */
  const bar = () => within(ui.getByTestId("bottom-nav"));
  const toSection = async (name: string) => {
    await act(async () => fireEvent.press(bar().getByRole("button", { name: t("navMore") })));
    await act(async () => fireEvent.press(within(ui.getByTestId("more-sheet")).getByRole("button", { name })));
    await waitFor(() => expect(ui.queryByTestId("more-sheet")).toBeNull());
  };
  return { ui, press, bar, toSection };
};
const chats = new RegExp(`^${t("navChats")}`);

test("a section opens from More under the bar, keeps its place there, and Chats is one tap back", async () => {
  const { ui, bar, toSection } = await mount();
  expect(bar().getByRole("tab", { name: t("navTasks") })).toBeVisible();
  await toSection(t("routines"));
  expect(ui.getByRole("header", { name: t("routines") })).toBeVisible();
  // The bar now offers the section in use instead of the last one, and marks it.
  expect(bar().getByRole("tab", { name: t("routines") }).props.accessibilityState).toEqual({ selected: true });
  expect(bar().queryByRole("tab", { name: t("navTasks") })).toBeNull();
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: chats })));
  expect(ui.queryByRole("header", { name: t("routines") })).toBeNull();
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  // And one tap there again.
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: t("routines") })));
  expect(ui.getByRole("header", { name: t("routines") })).toBeVisible();
  await ui.unmount();
});

test("from a conversation to a section and back to that conversation, one tap each way", async () => {
  const { ui, press } = await mount();
  await press("button", "Launch planning");
  expect(ui.getByText("Conversation: Launch planning")).toBeVisible();
  await press("button", "Sections from the chat");
  await act(async () =>
    fireEvent.press(within(ui.getByTestId("more-sheet")).getByRole("button", { name: t("projects") })),
  );
  expect(ui.queryByText("Conversation: Launch planning")).toBeNull();
  expect(ui.getByRole("header", { name: t("projects") })).toBeVisible();
  await press("button", t("backToChat", { title: "Launch planning" }));
  expect(ui.getByText("Conversation: Launch planning")).toBeVisible();
  await ui.unmount();
});

test("with no conversation opened, or one no longer listed, a section offers none", async () => {
  mockStored.set("apx.lastChat", "gone");
  const { ui, toSection } = await mount();
  await toSection(t("agents"));
  expect(ui.queryByRole("button", { name: t("backToChat", { title: "Launch planning" }) })).toBeNull();
  await ui.unmount();
});

test("the section and the chat last used come back when the app opens again", async () => {
  mockStored.set("apx.lastSection", "memory");
  mockStored.set("apx.lastChat", "home");
  const { ui, bar } = await mount();
  expect(bar().getByRole("tab", { name: t("memory") })).toBeVisible();
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: t("navInbox") })));
  expect(ui.getByRole("button", { name: t("backToChat", { title: "Launch planning" }) })).toBeVisible();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a stored section this version does not know leaves the usual one", async () => {
  mockStored.set("apx.lastSection", "unknown");
  const { ui, bar } = await mount();
  expect(bar().getByRole("tab", { name: t("navTasks") })).toBeVisible();
  await ui.unmount();
});

test("Android's back leaves a section for the chats before it leaves the app", async () => {
  const handlers: Array<Parameters<typeof BackHandler.addEventListener>[1]> = [];
  const event = {} as Parameters<(typeof handlers)[number]>[0];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_, handler) => {
    handlers.push(handler);
    return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
  });
  const { ui, toSection } = await mount();
  await toSection(t("agents"));
  let handled: boolean | null | undefined;
  await act(async () => {
    handled = handlers.at(-1)?.(event);
  });
  expect(handled).toBe(true);
  expect(ui.queryByRole("header", { name: t("agents") })).toBeNull();
  await act(async () => {
    handled = handlers.at(-1)?.(event);
  });
  expect(handled).toBe(false);
  await ui.unmount();
});

test("a chat opened from a section comes back to that section", async () => {
  const data = inboxFixtures();
  const shown = data.threads.find((thread) => thread.id === "home") as Thread;
  mockStored.set("apx.lastChat", shown.id);
  mockStored.set("apx.lastSection", "agents");
  const { ui, press, bar } = await mount();
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: t("agents") })));
  await press("button", t("backToChat", { title: shown.title }));
  expect(ui.getByText(`Conversation: ${shown.title}`)).toBeVisible();
  // The section is still under it, for the back button.
  expect(ui.getByRole("header", { name: t("agents"), includeHiddenElements: true })).toBeTruthy();
  await ui.unmount();
});
