import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { BackHandler } from "react-native";
import type { Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { SECTIONS } from "../src/nav/places";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { WorkspaceScreen } from "../src/WorkspaceScreen";
import { credentials, deferred, transport } from "./transport.test-support";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);
// Boundaries of the phone this screen does not exercise here: the gallery, notifications, the car and the voice.
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/hooks/useNotifications", () => ({
  useNotifications: () => ({ status: { state: "push" }, enable: jest.fn() }),
}));
jest.mock("../src/notifications", () => ({ setViewingThread: jest.fn() }));
jest.mock("expo-video", () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
let mockTapped: (response: object) => void = () => {};
jest.mock("expo-notifications", () => ({
  addNotificationResponseReceivedListener: (listener: typeof mockTapped) => {
    mockTapped = listener;
    return { remove: () => {} };
  },
  clearLastNotificationResponse: () => {},
  getLastNotificationResponseAsync: async () => null,
}));
const mockStored = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStored.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStored.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStored.delete(key)),
}));
// The conversation itself has tests of its own; here it is a page that names its chat and goes back.
jest.mock("../src/ChatScreen", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  return {
    ChatScreen: ({ base, onBack }: { base: { title: string }; onBack: () => void }) => (
      <>
        <Text>{`Conversation: ${base.title}`}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Leave the chat" onPress={onBack} />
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
  const openMenu = () => press("button", t("menu"));
  const closed = () => waitFor(() => expect(ui.queryByTestId("menu")).toBeNull());
  const toSection = async (name: string) => {
    await openMenu();
    await act(async () => fireEvent.press(within(ui.getByTestId("menu")).getByRole("button", { name })));
    await closed();
  };
  return { ui, press, bar, toSection, openMenu, closed };
};
/** A place fades in, so its first frame does not count as visible yet. */
const seen = (find: () => unknown) => waitFor(() => expect(find()).toBeVisible(), { timeout: 10_000 });
/** A notification opens its chat from anywhere, the settings too. */
const toChat = async (ui: Awaited<ReturnType<typeof mount>>["ui"]) => {
  await act(async () => mockTapped({ notification: { request: { content: { data: { thread_id: "home" } } } } }));
  await waitFor(() => expect(ui.getByText("Conversation: Launch planning")).toBeVisible());
};
const chats = new RegExp(`^${t("navChats")}`);

test("a channel opens only its account's chats and can return or show all chats", async () => {
  mockStored.set("apx.view.agents", "agent_a");
  mockStored.set("apx.view.projects", "default");
  mockStored.set("apx.view.hiddenChannels", "email_a");
  mockStored.set("apx.view.byChannel", "off");
  const channels = [
    { id: "email_a", label: "Acme mail", type: "email", agent_id: "agent_b", enabled: true },
    { id: "email_b", label: "Northwind mail", type: "email", agent_id: "agent_b", enabled: true },
    { id: "social", label: "Acme Social", type: "instagram", agent_id: "agent_a", enabled: false },
  ];
  const data = inboxFixtures();
  const conversation = (id: string, title: string, account: string, patch?: Partial<Thread>): Thread => ({
    id,
    title,
    kind: "channel",
    state: "idle",
    agent_ids: ["agent_b"],
    project_id: "project_b",
    updated_at: "2026-10-19T10:00:00Z",
    preview: "",
    unread: 0,
    channel: { id: account, conversation: id },
    ...patch,
  });
  Object.assign(net.responses, {
    "channels.list": { channels },
    "threads.list": {
      threads: [
        ...data.threads,
        conversation("invoice", "Acme invoice", "email_a"),
        conversation("quote", "Northwind quote", "email_b", { parent_id: "invoice", state: "running" }),
        conversation("old", "Archived invoice", "email_a", { archived: true }),
      ],
    },
  });
  const handlers: Array<Parameters<typeof BackHandler.addEventListener>[1]> = [];
  const androidBack = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_, handler) => {
    handlers.push(handler);
    return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
  });
  const { ui, press, toSection } = await mount();
  await press("tab", t("chatsOfRoutines"));
  await toSection(t("channels"));
  await press("button", /^Acme mail/);
  await seen(() => ui.getByRole("header", { name: "Acme mail" }));
  await seen(() => ui.getByRole("button", { name: "Acme invoice" }));
  expect(ui.queryByText("Northwind quote")).toBeNull();
  expect(ui.queryByText("Archived invoice")).toBeNull();
  expect(ui.queryByText("Launch planning")).toBeNull();
  expect(ui.queryByRole("tab", { name: t("chatsOfRoutines") })).toBeNull();
  await press("button", "Acme invoice");
  await seen(() => ui.getByText("Conversation: Acme invoice"));
  await press("button", "Leave the chat");
  await seen(() => ui.getByRole("header", { name: "Acme mail" }));
  await press("button", t("back"));
  await seen(() => ui.getByRole("header", { name: t("channels") }));

  await press("button", /^Northwind mail/);
  await seen(() => ui.getByRole("button", { name: "Northwind quote" }));
  expect(ui.queryByText("Acme invoice")).toBeNull();
  const event = {} as Parameters<(typeof handlers)[number]>[0];
  await act(async () => expect(handlers.at(-1)?.(event)).toBe(true));
  androidBack.mockRestore();
  await seen(() => ui.getByRole("header", { name: t("channels") }));
  await press("button", /^Acme Social/);
  await seen(() => ui.getByRole("header", { name: "Acme Social" }));
  await seen(() => ui.getByText(t("channelNoChats")));
  expect(mockStored.get("apx.view.hiddenChannels")).toBe("email_a");
  await press("button", t("channelShowAllChats"));
  await seen(() => ui.getByRole("header", { name: t("navChats") }));
  await seen(() => ui.getByRole("button", { name: "Acme invoice" }));
  await seen(() => ui.getByRole("button", { name: "Launch planning" }));
  expect(ui.getByRole("button", { name: t("filterChats") })).toBeVisible();
  expect(mockStored.get("apx.view.byChannel")).toBe("off");
  await ui.unmount();
});

test("a section opens from the menu, keeps its place in the bar, and Chats is one tap back", async () => {
  const { ui, bar, toSection } = await mount();
  expect(bar().getByRole("tab", { name: t("navTasks") })).toBeVisible();
  await toSection(t("agents"));
  await seen(() => ui.getByRole("header", { name: t("agents") }));
  // The bar offers the section in use instead of the one before, and marks it.
  expect(bar().getByRole("tab", { name: t("agents") }).props.accessibilityState).toEqual({ selected: true });
  expect(bar().queryByRole("tab", { name: t("navTasks") })).toBeNull();
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: chats })));
  expect(ui.queryByRole("header", { name: t("agents") })).toBeNull();
  await seen(() => ui.getByRole("button", { name: "Launch planning" }));
  // And one tap there again.
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: t("agents") })));
  await seen(() => ui.getByRole("header", { name: t("agents") }));
  await ui.unmount();
});

test("the sections also rise from the bar in a list, with the owner and the settings left to the side menu", async () => {
  const { ui, bar } = await mount();
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: t("navMore") })));
  const sheet = () => within(ui.getByTestId("more-sheet"));
  expect(sheet().getAllByRole("button")).toHaveLength(SECTIONS.length);
  expect(sheet().queryByText(t("settings"))).toBeNull();
  await act(async () => fireEvent.press(sheet().getByRole("button", { name: t("memory") })));
  await waitFor(() => expect(ui.queryByTestId("more-sheet")).toBeNull());
  await seen(() => ui.getByRole("header", { name: t("memory") }));
  expect(bar().getByRole("tab", { name: t("memory") }).props.accessibilityState).toEqual({ selected: true });
  await ui.unmount();
});

test("every place has the menu, and a page over them has the way back in its place", async () => {
  const { ui, press, toSection } = await mount();
  const places = [
    t("navTasks"),
    t("routines"),
    t("placeApps"),
    t("projects"),
    t("agents"),
    t("hats"),
    t("channels"),
    t("memory"),
    t("files"),
    t("placeShared"),
    t("settings"),
  ];
  for (const name of places) {
    await toSection(name);
    expect(ui.getAllByRole("button", { name: t("menu") })).toHaveLength(1);
    expect(ui.queryByRole("button", { name: t("back") })).toBeNull();
  }
  await toSection(t("navTasks"));
  await press("button", t("tkAdd"));
  await seen(() => ui.getByRole("button", { name: t("back") }));
  expect(ui.queryByRole("button", { name: t("menu") })).toBeNull();
  await ui.unmount();
});

test("a conversation opens from the menu's recent ones and is one tap away from a section", async () => {
  const { ui, press, openMenu, closed, toSection } = await mount();
  await openMenu();
  // What is behind the menu is out of reach.
  expect(ui.queryByRole("button", { name: t("menu") })).toBeNull();
  await act(async () =>
    fireEvent.press(within(ui.getByTestId("menu")).getByRole("button", { name: "Launch planning" })),
  );
  await closed();
  expect(ui.getByText("Conversation: Launch planning")).toBeVisible();
  await press("button", "Leave the chat");
  await waitFor(() => expect(ui.queryByText("Conversation: Launch planning")).toBeNull());
  await toSection(t("projects"));
  await press("button", t("backToChat", { title: "Launch planning" }));
  expect(ui.getByText("Conversation: Launch planning")).toBeVisible();
  await ui.unmount();
});

test("a screen reader reaches the bar inside a chat, and nothing behind the menu", async () => {
  mockStored.set("apx.lastChat", "home");
  const { ui, press, openMenu, bar, toSection } = await mount();
  await toSection(t("agents"));
  const resume = () => ui.queryByRole("button", { name: t("backToChat", { title: "Launch planning" }) });
  expect(resume()).toBeVisible();
  expect(bar().getAllByRole("tab").length).toBeGreaterThan(0);
  await openMenu();
  expect(resume()).toBeNull();
  expect(ui.queryAllByRole("tab")).toEqual([]);
  await press("button", t("close"));
  await waitFor(() => expect(resume()).toBeVisible());
  await press("button", t("backToChat", { title: "Launch planning" }));
  expect(ui.getByText("Conversation: Launch planning")).toBeVisible();
  expect(resume()).toBeNull();
  expect(ui.queryByRole("header", { name: t("agents") })).toBeNull();
  expect(bar().getByRole("tab", { name: chats })).toBeVisible();
  await ui.unmount();
});

test("the bar stays inside a chat and leads out of it", async () => {
  const { ui, press, bar } = await mount();
  const shown = () => ui.queryByText("Conversation: Launch planning");
  await press("button", "Launch planning");
  expect(shown()).toBeVisible();
  expect(bar().getByRole("tab", { name: chats }).props.accessibilityState).toEqual({ selected: true });
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: chats })));
  await waitFor(() => expect(shown()).toBeNull());
  await press("button", "Launch planning");
  await act(async () => fireEvent.press(bar().getByRole("tab", { name: t("navTasks") })));
  await waitFor(() => expect(shown()).toBeNull());
  await seen(() => ui.getByRole("header", { name: t("navTasks") }));
  await ui.unmount();
});

test("only the settings go without the bar", async () => {
  const { ui, press, toSection } = await mount();
  await toSection(t("settings"));
  expect(ui.queryByTestId("bottom-nav")).toBeNull();
  await press("button", new RegExp(`^${t("setSounds")}`));
  await seen(() => ui.getByRole("button", { name: t("back") }));
  expect(ui.queryByTestId("bottom-nav")).toBeNull();
  await toChat(ui);
  expect(ui.getByTestId("bottom-nav")).toBeVisible();
  await ui.unmount();
});

test("a tapped notification and a scanned link show their chat, not the menu that was open over it", async () => {
  const { ui, openMenu, closed, press } = await mount();
  const shown = () => ui.queryByText("Conversation: Launch planning");
  await openMenu();
  await act(async () => mockTapped({ notification: { request: { content: { data: { thread_id: "home" } } } } }));
  await closed();
  await waitFor(() => expect(shown()).toBeVisible());
  await press("button", "Leave the chat");
  await waitFor(() => expect(shown()).toBeNull());
  await openMenu();
  const [home] = inboxFixtures().threads.filter((thread) => thread.id === "home");
  net.responses["threads.read"] = {};
  net.responses["threads.get"] = { thread: home, messages: [], runs: [] };
  await ui.rerender(
    <WorkspaceScreen creds={credentials} onUnpair={jest.fn()} focus={{ thread_id: "home" }} onFocused={jest.fn()} />,
  );
  await closed();
  await waitFor(() => expect(shown()).toBeVisible());
  await ui.unmount();
});

test("a tapped notice about a chat not on the list yet opens it, and one with no chat opens where it is settled", async () => {
  const { ui, openMenu, closed, press } = await mount();
  const tap = (data: Record<string, string>) =>
    act(async () => mockTapped({ notification: { request: { content: { data } } } }));
  const [home] = inboxFixtures().threads.filter((thread) => thread.id === "home");
  net.responses["threads.read"] = {};
  net.responses["threads.get"] = { thread: { ...home, id: "th_alex", title: "Alex" }, messages: [], runs: [] };
  await tap({ thread_id: "th_alex", kind: "channel", ref: "unanswered:th_alex" });
  await waitFor(() => expect(ui.queryByText("Conversation: Alex")).toBeVisible());
  await press("button", "Leave the chat");
  await openMenu();
  await tap({ kind: "channel", ref: "pairing:ABC" });
  await closed();
  await seen(() => ui.getByRole("header", { name: t("navInbox") }));
  await ui.unmount();
});

test("the menu's search lands on the chats with the words ready to type", async () => {
  const { ui, openMenu, closed, toSection } = await mount();
  await toSection(t("agents"));
  await openMenu();
  await act(async () =>
    fireEvent.press(within(ui.getByTestId("menu")).getByRole("button", { name: t("searchChats") })),
  );
  await closed();
  await seen(() => ui.getByPlaceholderText(t("searchChats")));
  expect(ui.queryByRole("header", { name: t("agents") })).toBeNull();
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

test("a card in the inbox leads to its task or its section, and stays while its chat cannot be opened", async () => {
  const at = "2026-10-07T10:00:00Z";
  const card = (id: string, extra: object) => ({ id, level: "info", title: id, body: "", created_at: at, ...extra });
  const [task] = inboxFixtures().tasks;
  if (!task) throw new Error("the fixtures have no task");
  net.responses["notifications.list"] = {
    unread: 3,
    notifications: [
      card("Request from Alex", { kind: "task", ref: task.id }),
      card("Sam", { kind: "channel", thread_id: "gone" }),
      card("Kim", { kind: "channel", ref: "pairing:ABC123" }),
    ],
  };
  Object.assign(net.responses, {
    "notifications.read": {},
    "pairing.respond": {},
    "pairing.list": {
      requests: [{ code: "ABC123", channel: "wa", external_id: "15550100000@s.whatsapp.net", name: "Kim" }],
    },
  });
  net.faults["threads.get"] = { code: "not_found", message: "no such thread" };
  net.faults["tasks.get"] = { code: "not_found", message: "not asked here" };
  const { ui, bar, press } = await mount();
  const inbox = () =>
    act(async () => fireEvent.press(bar().getByRole("tab", { name: new RegExp(`^${t("navInbox")}`) })));
  await inbox();
  // Newest first and all at once: the task's is the first.
  await act(async () => fireEvent.press(ui.getAllByRole("button", { name: t("view") })[0] as never));
  await seen(() => ui.getByRole("button", { name: t("tkStateChange", { state: t("tkAtWorking") }) }));
  await press("button", t("back"));
  await inbox();
  await act(async () => fireEvent.press(ui.getByRole("button", { name: t("view") })));
  await waitFor(() => expect(ui.getByText("Sam")).toBeVisible());
  expect(ui.getByText("+15550100000", { exact: false })).toBeVisible();
  await act(async () => fireEvent.press(ui.getByRole("button", { name: t("approveContact") })));
  await waitFor(() => expect(ui.queryByText("Kim")).toBeNull());
  expect(net.calls.find((call) => call.method === "pairing.respond")?.params).toMatchObject({
    code: "ABC123",
    decision: "contact",
  });
  await ui.unmount();
});

test("while the phone connects it says so; there are no chats only once the computer answered that", async () => {
  const held = deferred<{ threads: Thread[] }>();
  net.responses["threads.list"] = held.promise;
  const ui = await render(<WorkspaceScreen creds={credentials} onUnpair={jest.fn()} />);
  expect(ui.getByText(t("connecting"))).toBeVisible();
  expect(ui.queryByText(t("noChats"))).toBeNull();
  await act(async () => held.resolve({ threads: [] }));
  expect(await ui.findByText(t("noChats"))).toBeTruthy();
  expect(ui.queryByText(t("connecting"))).toBeNull();
  await ui.unmount();
});

test("a first read that fails is not an empty office: the phone goes on connecting", async () => {
  let asked = 0;
  net.responses["threads.list"] = () => {
    asked++;
    return new Error("Network request failed");
  };
  const ui = await render(<WorkspaceScreen creds={credentials} onUnpair={jest.fn()} />);
  await waitFor(() => expect(asked).toBeGreaterThan(0));
  await act(async () => {});
  expect(ui.getByText(t("connecting"))).toBeVisible();
  expect(ui.queryByText(t("noChats"))).toBeNull();
  await ui.unmount();
});
