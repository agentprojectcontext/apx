import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import { inboxTree } from "../src/hooks/inboxTree";
import { t } from "../src/i18n";
import { ChatsPage } from "../src/pages/ChatsPage";
import { InboxRow, LIST_FACE, ThreadAvatar } from "../src/pages/InboxRows";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { themes } from "../src/ui/theme";
import { ALL_CHATS } from "../src/viewPrefs";
import { deferred } from "./transport.test-support";

// The contacts' pictures come through the media cache, which needs the phone's gallery module.
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected fixture or rendered row");
  return value;
}

const mount = async (patch: Partial<Omit<React.ComponentProps<typeof ChatsPage>, "account">> = {}) => {
  const props = {
    data: inboxFixtures(),
    open: jest.fn(),
    create: jest.fn(),
    refresh: jest.fn(async () => {}),
    filter: ALL_CHATS,
    setFilter: jest.fn(),
    ...patch,
  };
  return { ...(await render(<ChatsPage {...props} />)), props };
};
const showTab = (ui: Awaited<ReturnType<typeof mount>>, name: string) =>
  act(async () => fireEvent.press(ui.getByRole("tab", { name })));

test("calls fold together without double-counting and distinguish manual calls from voice requests", async () => {
  const data = inboxFixtures();
  const base = required(data.threads[0]);
  data.threads.push(
    {
      ...base,
      id: "voice_a",
      kind: "call",
      title: "Old request",
      call: { mode: "quick" },
      unread: 2,
      parent_id: undefined,
      task_id: undefined,
    },
    {
      ...base,
      id: "manual_b",
      kind: "call",
      title: "Old call",
      call: { mode: "call" },
      unread: 4,
      parent_id: undefined,
      task_id: undefined,
    },
    {
      ...base,
      id: "voice_c",
      kind: "call",
      title: "Older request",
      call: { mode: "quick" },
      unread: 0,
      parent_id: undefined,
      task_id: undefined,
    },
  );
  const ui = await mount({ data });
  const bundle = ui.getByRole("button", { name: new RegExp(`^${t("voiceCalls")}`) });
  expect(bundle.props.accessibilityLabel).toBe(`${t("voiceCalls")}, 3`);
  expect(bundle.props.accessibilityState).toEqual({ expanded: false });
  expect(within(bundle).getByText("3")).toBeVisible();
  expect(within(bundle).getByText("6")).toBeVisible();
  expect(ui.queryByRole("button", { name: t("expandSessions", { name: t("voiceCalls") }) })).toBeNull();
  expect(ui.queryByRole("button", { name: t("voiceRequest") })).toBeNull();
  await fireEvent.press(bundle);
  expect(ui.props.open).not.toHaveBeenCalled();
  expect(bundle.props.accessibilityState).toEqual({ expanded: true });
  expect(ui.queryByRole("button", { name: t("collapseSessions", { name: t("voiceCalls") }) })).toBeNull();
  expect(ui.getAllByRole("button", { name: t("voiceRequest") })).toHaveLength(2);
  expect(ui.getByRole("button", { name: t("voiceManualCall") })).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("voiceManualCall") }));
  expect(ui.props.open).toHaveBeenLastCalledWith(expect.objectContaining({ id: "manual_b" }));
  await fireEvent.press(bundle);
  expect(ui.queryByRole("button", { name: t("voiceRequest") })).toBeNull();
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  await ui.unmount();
});

test("a routine is one row that opens its latest run; same-name routines and legacy runs stay apart", async () => {
  const ui = await mount();
  await showTab(ui, t("chatsOfRoutines"));
  const rows = ui.getAllByRole("button", { name: "Daily review" });
  expect(rows).toHaveLength(2);
  const first = required(rows[0]);
  // Its past runs are picked inside its chat: no fold in the list.
  expect(ui.queryByRole("button", { name: t("expandSessions", { name: "Daily review" }) })).toBeNull();
  expect(within(first).getByText("3")).toBeVisible();
  await fireEvent.press(first);
  expect(ui.props.open).toHaveBeenLastCalledWith(expect.objectContaining({ id: "run_today" }));
  expect(ui.queryByText("Yesterday")).toBeNull();
  expect(ui.getByRole("button", { name: "Legacy routine" })).toBeVisible();
  await ui.unmount();
});

test("chat sessions expand recursively, keep independent open actions, unread totals and failed state", async () => {
  const ui = await mount();
  const root = ui.getByRole("button", { name: "Launch planning" });
  expect(within(root).getByText("5")).toBeVisible();
  expect(within(root).getByText(t("inboxFailed"))).toBeVisible();
  await fireEvent.press(root);
  expect(ui.props.open).toHaveBeenLastCalledWith(expect.objectContaining({ id: "home" }));
  await fireEvent.press(ui.getByRole("button", { name: t("expandSessions", { name: "Launch planning" }) }));
  expect(ui.getByRole("button", { name: "Research sources" })).toBeVisible();
  expect(ui.queryByRole("button", { name: "Verify sources" })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("expandSessions", { name: "Research sources" }) }));
  await fireEvent.press(ui.getByRole("button", { name: "Verify sources" }));
  expect(ui.props.open).toHaveBeenLastCalledWith(expect.objectContaining({ id: "session_b" }));
  expect(ui.queryByText("Archived session")).toBeNull();
  await ui.unmount();
});

test("a task's chats are in the task, not in Chats: no tab, no row, no unread mark, nothing found", async () => {
  const data = inboxFixtures();
  for (const thread of data.threads) thread.unread = thread.id.startsWith("task_") ? 2 : 0;
  const ui = await mount({ data });
  expect(ui.getAllByRole("tab").map((tab) => tab.props.accessibilityLabel ?? tab.props["aria-label"])).toHaveLength(2);
  expect(ui.queryByRole("button", { name: "Prepare launch" })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("searchChats") }));
  await fireEvent.changeText(ui.getByPlaceholderText(t("searchChats")), "Prepare launch");
  expect(ui.getByText(t("filterNone"))).toBeVisible();
  await ui.unmount();
});

test("a task at work shows on the strip and opens the task", async () => {
  const data = inboxFixtures();
  const chat = required(data.threads.find((thread) => thread.id === "task_chat_a"));
  chat.state = "working";
  const openTask = jest.fn();
  const ui = await mount({ data, openTask });
  const strip = ui.getByLabelText(t("workingNow", { n: 2 }));
  await fireEvent.press(required(within(strip).getAllByRole("button")[0]));
  expect(openTask).toHaveBeenCalledWith("task_a");
  expect(ui.props.open).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a task's chat that asks something opens where it is answered", async () => {
  const data = inboxFixtures();
  for (const thread of data.threads) if (thread.state === "input-required") thread.state = "completed";
  required(data.threads.find((thread) => thread.id === "task_chat_a")).state = "input-required";
  const openTask = jest.fn();
  const ui = await mount({ data, openTask });
  const strip = ui.getByLabelText(t("workingNow", { n: 1 }));
  await fireEvent.press(within(strip).getByRole("button"));
  expect(openTask).not.toHaveBeenCalled();
  expect(ui.props.open).toHaveBeenCalledWith(expect.objectContaining({ id: "task_chat_a" }));
  await ui.unmount();
});

test("search exposes matching nested sessions with ancestry, filters unrelated rows and clears cleanly", async () => {
  const ui = await mount();
  await fireEvent.press(ui.getByRole("button", { name: t("searchChats") }));
  await fireEvent.changeText(ui.getByPlaceholderText(t("searchChats")), "Verify sources");
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  expect(ui.getByRole("button", { name: "Research sources" })).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: "Verify sources" }));
  expect(ui.props.open).toHaveBeenLastCalledWith(expect.objectContaining({ id: "session_b" }));
  expect(ui.queryByRole("button", { name: "Launch team" })).toBeNull();
  await fireEvent.changeText(ui.getByPlaceholderText(t("searchChats")), "No matching session");
  expect(ui.getByText(t("filterNone"))).toBeVisible();
  await fireEvent.changeText(ui.getByPlaceholderText(t("searchChats")), "");
  expect(ui.getByRole("button", { name: "Launch team" })).toBeVisible();
  await ui.unmount();
});

test("chats and routines each have a tab, as in the panel", async () => {
  const ui = await mount();
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  expect(ui.queryByRole("button", { name: "Prepare launch" })).toBeNull();
  expect(ui.queryByRole("button", { name: "Daily review" })).toBeNull();
  await showTab(ui, t("chatsOfRoutines"));
  expect(ui.getAllByRole("button", { name: "Daily review" }).length).toBeGreaterThan(0);
  expect(ui.queryByRole("button", { name: "Launch planning" })).toBeNull();
  expect(ui.queryByRole("button", { name: "Prepare launch" })).toBeNull();
  await ui.unmount();
});

test("the filter picks projects as it picks agents, and a new chat starts beside the search", async () => {
  const ui = await mount({ filter: { ...ALL_CHATS, projects: ["project_b"] } });
  expect(ui.getByRole("button", { name: "Northwind review" })).toBeVisible();
  expect(ui.queryByRole("button", { name: "Launch team" })).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("filterChatsOn") }));
  await fireEvent.press(ui.getByText("Acme"));
  expect(ui.props.setFilter).toHaveBeenLastCalledWith({ ...ALL_CHATS, projects: ["project_b", "project_a"] });
  await fireEvent.press(ui.getByText(t("filterAllProjects")));
  expect(ui.props.setFilter).toHaveBeenLastCalledWith(ALL_CHATS);
  await fireEvent.press(ui.getByRole("button", { name: t("newChat") }));
  expect(ui.props.create).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

test("refresh indicator resets after rejection without changing or losing the list", async () => {
  const pending = deferred<void>();
  const ui = await mount({ refresh: () => pending.promise });
  const control = ui.getByTestId("chats-list").props.refreshControl;
  await act(async () => {
    control.props.onRefresh();
  });
  expect(ui.getByTestId("chats-list").props.refreshControl.props.refreshing).toBe(true);
  await act(async () => {
    pending.reject(new Error("Offline"));
    await pending.promise.catch(() => undefined);
  });
  expect(ui.getByTestId("chats-list").props.refreshControl.props.refreshing).toBe(false);
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  await ui.unmount();
});

test("a group pair takes a little more than one face; a delegation pair shows the target then the caller", async () => {
  const data = inboxFixtures();
  const home = required(data.threads.find((thread) => thread.id === "home"));
  const ui = await render(<ThreadAvatar thread={home} agents={data.agents} size={34} />);
  expect(ui.getByLabelText("Coordinator")).toHaveStyle({ width: 34, height: 34 });
  await ui.rerender(
    <ThreadAvatar
      thread={required(data.threads.find((thread) => thread.id === "group"))}
      agents={data.agents}
      size={34}
    />,
  );
  expect(ui.getByLabelText(t("groupAgents", { first: "Coordinator", second: "Researcher" }))).toHaveStyle({
    width: 38,
    height: 38,
  });
  await ui.rerender(
    <ThreadAvatar
      thread={required(data.threads.find((thread) => thread.id === "session_a"))}
      agents={data.agents}
      size={34}
      caller="agent_a"
    />,
  );
  expect(ui.getByLabelText(t("delegationPair", { target: "Researcher", caller: "Coordinator" }))).toHaveStyle({
    width: 34,
    height: 34,
  });
  await ui.unmount();
  const row = await render(
    <InboxRow node={required(inboxTree([home], { routines: true })[0])} data={data} open={jest.fn()} />,
  );
  expect(row.getByLabelText("Coordinator")).toHaveStyle({ width: LIST_FACE, height: LIST_FACE });
  await row.unmount();
});

test("a chat's row names its project, unless the list or the row above already does", async () => {
  const data = inboxFixtures();
  const group = required(data.threads.find((thread) => thread.id === "group"));
  const node = required(inboxTree([group], { routines: true })[0]);
  const ui = await render(<InboxRow node={node} data={data} open={jest.fn()} />);
  expect(ui.getByText("Acme")).toHaveStyle({ color: themes.dark.tones.neutral.fg });
  await ui.rerender(<InboxRow node={node} data={data} open={jest.fn()} within="project_a" />);
  expect(ui.queryByText("Acme")).toBeNull();
  await ui.unmount();
});

test("a long press opens a chat's actions, holding the first list offers the archived and a filter shows its dot", async () => {
  const menu = jest.fn();
  const openArchived = jest.fn();
  const ui = await mount({ menu, openArchived });
  await fireEvent(ui.getByRole("button", { name: "Launch planning" }), "longPress");
  expect(menu).toHaveBeenLastCalledWith(expect.objectContaining({ id: "home" }));
  // The archived chats leave the list: holding the first list opens them.
  expect(ui.queryByText(t("archivedChats"))).toBeNull();
  await act(async () => fireEvent(ui.getByRole("tab", { name: t("chatsDirect") }), "longPress"));
  await act(async () => fireEvent.press(ui.getByText(t("seeArchived"))));
  await waitFor(() => expect(openArchived).toHaveBeenCalledTimes(1));
  expect(ui.queryByRole("button", { name: t("filterChatsOn") })).toBeNull();
  await ui.rerender(
    <ChatsPage {...ui.props} menu={menu} openArchived={openArchived} filter={{ ...ALL_CHATS, agents: ["agent_b"] }} />,
  );
  expect(ui.getByRole("button", { name: t("filterChatsOn") })).toBeVisible();
  expect(ui.queryByRole("button", { name: "Launch planning" })).toBeNull();
  expect(ui.getByRole("button", { name: "Research sources" })).toBeVisible();
  await ui.unmount();
});

test("channel accounts group under one row that unfolds, and the filter hides an account", async () => {
  const base = inboxFixtures();
  const on = (id: string, title: string, account: string, at: string, unread = 0) => ({
    ...required(base.threads[0]),
    id,
    title,
    kind: "contact",
    parent_id: undefined,
    task_id: undefined,
    routine_id: undefined,
    project_id: undefined,
    archived: false,
    pinned: false,
    preview: `Hi from ${title}`,
    unread,
    updated_at: at,
    channel: { id: account, conversation: id },
  });
  const data = {
    ...base,
    channels: [
      { id: "mail", type: "email", label: "Email", enabled: true, agent_id: "a" },
      { id: "wa_sales", type: "whatsapp", label: "WhatsApp sales", enabled: true, agent_id: "a" },
    ],
    threads: [
      ...base.threads,
      on("mail_a", "March invoice", "mail", "2030-01-01T10:00:00Z", 2),
      on("mail_b", "Weekly newsletter", "mail", "2030-01-01T11:00:00Z", 1),
      on("wa_a", "Northwind client", "wa_sales", "2030-01-01T09:00:00Z"),
    ],
  } as typeof base;
  const ui = await mount({ data });
  const mail = ui.getByRole("button", { name: "Email" });
  expect(within(mail).getByText("Weekly newsletter: Hi from Weekly newsletter")).toBeVisible();
  expect(within(mail).getByText("3")).toBeVisible();
  expect(ui.queryByRole("button", { name: "March invoice" })).toBeNull();
  await fireEvent.press(mail);
  expect(ui.props.open).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: "March invoice" }));
  expect(ui.props.open).toHaveBeenLastCalledWith(expect.objectContaining({ id: "mail_a" }));

  await fireEvent.press(ui.getByRole("button", { name: t("filterChats") }));
  expect(ui.getByText(t("filterChannels"))).toBeVisible();
  await fireEvent.press(ui.getByRole("switch", { name: "Email" }));
  expect(ui.props.setFilter).toHaveBeenLastCalledWith({ ...ALL_CHATS, hiddenChannels: ["mail"] });
  await fireEvent.press(ui.getByRole("switch", { name: t("filterByChannel") }));
  expect(ui.props.setFilter).toHaveBeenLastCalledWith({ ...ALL_CHATS, byChannel: false });
  await ui.unmount();

  const hidden = await mount({ data, filter: { ...ALL_CHATS, hiddenChannels: ["mail"], byChannel: false } });
  expect(hidden.queryByRole("button", { name: "Email" })).toBeNull();
  expect(hidden.queryByRole("button", { name: "March invoice" })).toBeNull();
  expect(hidden.getByRole("button", { name: "Northwind client" })).toBeVisible();
  await hidden.unmount();
});

test("holding a tab marks only that tab's chats read", async () => {
  const readThreads = jest.fn(async () => {});
  const ui = await mount({ readThreads });
  await act(async () => fireEvent(ui.getByRole("tab", { name: t("chatsOfRoutines") }), "longPress"));
  expect(ui.queryByText(t("seeArchived"))).toBeNull();
  await act(async () => fireEvent.press(ui.getByText(t("markAllRead"))));
  await waitFor(() => expect(readThreads).toHaveBeenCalledWith(["run_today"]));
  await ui.unmount();
});

test("the engines' sessions are a tab of Chats, and the lists come back as they were", async () => {
  const sessions = { create: jest.fn(), load: jest.fn(async () => {}), resume: jest.fn() };
  const without = await mount();
  expect(without.queryByRole("tab", { name: t("navSessions") })).toBeNull();
  await without.unmount();

  const ui = await mount({ sessions });
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  await showTab(ui, t("navSessions"));
  expect(ui.getByText(t("sessionsLead"))).toBeVisible();
  expect(ui.getByText(t("connectEngine"))).toBeVisible();
  // Search and filters are for the lists.
  expect(ui.queryByRole("button", { name: t("filterChats") })).toBeNull();
  expect(ui.queryByRole("button", { name: "Launch planning" })).toBeNull();
  await showTab(ui, t("chatsDirect"));
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  await ui.unmount();
});

test("every row keeps one line for the title and one for the last message, whatever it holds", async () => {
  const data = inboxFixtures();
  const long = "A long line that would not fit on a phone ".repeat(8).trim();
  const home = { ...required(data.threads[0]), title: long, preview: long, unread: 120 };
  const ui = await render(
    <InboxRow node={required(inboxTree([home], { routines: true })[0])} data={data} open={jest.fn()} />,
  );
  const row = ui.getByRole("button", { name: long });
  for (const line of within(row).getAllByText(long)) expect(line.props.numberOfLines).toBe(1);
  expect(within(row).getByText("99+")).toBeVisible();
  await ui.unmount();
});

test("a list that is not open says what waits in it", async () => {
  const ui = await mount();
  expect(ui.getByRole("tab", { name: t("chatsOfRoutines") }).props.accessibilityValue).toEqual({
    text: t("unreadChats", { n: 1 }),
  });
  await ui.unmount();
  const data = inboxFixtures();
  const read = await mount({ data: { ...data, threads: data.threads.map((thread) => ({ ...thread, unread: 0 })) } });
  expect(read.getByRole("tab", { name: t("chatsOfRoutines") }).props.accessibilityValue?.text).toBeUndefined();
  await read.unmount();
});

test("the top buttons are the page's own, and the menu's search opens in the first list", async () => {
  const ui = await mount({ sessions: { create: jest.fn(), load: jest.fn(async () => {}), resume: jest.fn() } });
  await showTab(ui, t("navSessions"));
  expect(ui.queryByRole("button", { name: t("searchChats") })).toBeNull();
  await ui.rerender(<ChatsPage {...ui.props} find={1} />);
  await fireEvent.changeText(ui.getByPlaceholderText(t("searchChats")), "Launch planning");
  expect(ui.getByRole("tab", { name: t("chatsDirect") }).props.accessibilityState).toEqual({ selected: true });
  expect(ui.getByRole("button", { name: "Launch planning" })).toBeVisible();
  // Closing it gives the title back, with the whole list.
  await fireEvent.press(ui.getByRole("button", { name: t("closeSearch") }));
  expect(ui.getByRole("header", { name: t("navChats") })).toBeVisible();
  expect(ui.getByRole("button", { name: "Launch team" })).toBeVisible();
  await ui.unmount();
});

test("a session that is a task's work carries the tasks icon", async () => {
  const data = inboxFixtures();
  const base = required(data.threads.find((thread) => thread.id === "home"));
  data.engines = [{ id: "claude", installed: true, ready: true }] as unknown as typeof data.engines;
  const session = { ...base, pinned: false, unread: 0, engine: "claude" as const };
  data.threads.push(
    { ...session, id: "of_task", title: "Launch code", kind: "a2a", parent_id: "task_chat_a" },
    { ...session, id: "loose", title: "Loose code" },
  );
  const ui = await mount({
    data,
    sessions: { create: jest.fn(), load: jest.fn(async () => {}), resume: jest.fn() },
  } as never);
  await showTab(ui, t("navSessions"));
  const row = (name: RegExp) => within(ui.getByRole("button", { name }));
  expect(row(/Launch code/).getByTestId("task-mark")).toBeVisible();
  expect(row(/Loose code/).queryByTestId("task-mark")).toBeNull();
  await ui.unmount();
});

test("open tasks have their own tab, which says when one waits, and a tap opens one", async () => {
  const data = inboxFixtures();
  const task = (id: string, extra: object) =>
    ({ id, title: id, kind: "task", state: "open", list: "tasks", view: "working", steps: [], ...extra }) as never;
  data.tasks = [task("Paint it", { view: "waiting" }), task("Sent", { state: "done", view: "done" })];
  const openTask = jest.fn();
  const ui = await mount({ data, openTask });
  expect(ui.getByRole("tab", { name: t("chatsOfTasks") }).props.accessibilityValue).toEqual({
    text: t("tasksWaiting", { n: 1 }),
  });
  await showTab(ui, t("chatsOfTasks"));
  expect(ui.queryByText("Sent")).toBeNull();
  await act(async () => fireEvent.press(ui.getByText("Paint it")));
  expect(openTask).toHaveBeenCalledWith("Paint it");
});

test("every engine on the computer lists its own sessions, and the rest open with See more", async () => {
  const data = inboxFixtures();
  data.engines = [
    { id: "acp:shelf", label: "Shelf Coder", installed: true, logged_in: true },
    { id: "acp:gone", label: "Not here", installed: false, logged_in: false },
  ];
  data.sessions = {
    "acp:shelf": Array.from({ length: 7 }, (_, i) => ({
      id: `s${i}`,
      title: `Shelf ${i}`,
      cwd: "/work/acme",
      updated_at: "2026-10-02T10:00:00.000Z",
      app: "Shelf Desktop",
    })),
  };
  const sessions = { create: jest.fn(), load: jest.fn(async () => {}), resume: jest.fn(async () => data.threads[0]) };
  const ui = await mount({ data, sessions: sessions as never });
  await showTab(ui, t("navSessions"));
  expect(ui.getByText("Shelf Coder")).toBeVisible();
  expect(ui.queryByText("Not here")).toBeNull();
  expect(sessions.load).toHaveBeenCalledWith("acp:shelf");
  expect(ui.getAllByText("Shelf Desktop · acme")).toHaveLength(5);
  await fireEvent.press(ui.getByText(t("moreSessions", { n: 2 })));
  await fireEvent.press(ui.getByRole("button", { name: /Shelf 6/ }));
  expect(sessions.resume).toHaveBeenCalledWith("acp:shelf", "s6");
  await ui.unmount();
});
