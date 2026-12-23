import { act, fireEvent, render, within } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { emptyWorkspace, type Workspace } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { AppMenu } from "../src/nav/AppMenu";
import { SECTIONS } from "../src/nav/places";
import { inboxFixtures } from "../src/preview/inboxFixtures";

// The contacts' pictures come through the media cache, which needs the phone's gallery module.
jest.mock("../src/chat/mediaFiles", () => ({}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const GB = 1024 ** 3;

const mount = async (data: Workspace, patch: Partial<React.ComponentProps<typeof AppMenu>> = {}) => {
  const calls = { go: jest.fn(), openChat: jest.fn(), search: jest.fn(), newChat: jest.fn() };
  // The menu slides away and what was picked happens at once.
  const close = jest.fn((then?: () => void) => then?.());
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <AppMenu
        data={data}
        host="127.0.0.1"
        online
        current="chats"
        {...calls}
        close={close}
        freeSpace={jest.fn(async () => 2 * GB)}
        {...patch}
      />
    </SafeAreaProvider>,
  );
  return { ui, close, ...calls };
};

test("with the disk almost full, the menu says how much is left and frees what APX rebuilds on its own", async () => {
  const freeSpace = jest.fn(async () => 2 * GB);
  const { ui } = await mount({ ...emptyWorkspace, disk: { free_bytes: 0.5 * GB, low: true } }, { freeSpace });
  expect(ui.getByText(t("diskLow", { free: "512.0 MB" }))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("diskFree") }));
  expect(freeSpace).toHaveBeenCalledTimes(1);
  expect(await ui.findByText(t("diskFreed", { size: "2.0 GB" }))).toBeVisible();
  await ui.unmount();
});

test("with room on the disk, or an older core that does not say, there is no warning", async () => {
  for (const disk of [{ free_bytes: 90 * GB, low: false }, undefined]) {
    const { ui } = await mount({ ...emptyWorkspace, ...(disk ? { disk } : {}) });
    expect(ui.queryByRole("button", { name: t("diskFree") })).toBeNull();
    await ui.unmount();
  }
});

test("every section, the settings and About are one tap away, and the menu closes itself", async () => {
  const places = [...SECTIONS.map((section) => [section.id, t(section.label)]), ["settings", t("settings")]];
  for (const [id, name] of [...places, ["about", t("about")]]) {
    const { ui, go, close } = await mount(inboxFixtures());
    await act(async () => fireEvent.press(ui.getByRole("button", { name })));
    expect(go).toHaveBeenCalledWith(id);
    expect(close).toHaveBeenCalledTimes(1);
    await ui.unmount();
  }
});

test("a section says how many there are, a failed routine in their place, and where the owner is now", async () => {
  const data = inboxFixtures();
  const { ui } = await mount(data, { current: "routines" });
  const row = () => ui.getByRole("button", { name: t("routines") });
  expect(row().props.accessibilityValue).toEqual({ text: "2" });
  expect(row().props.accessibilityState).toEqual({ selected: true });
  expect(ui.getByRole("button", { name: t("navTasks") }).props.accessibilityState).toEqual({ selected: false });
  await ui.unmount();

  const [first, ...rest] = data.routines;
  const failed = { ...first, last: { state: "failed" } } as (typeof data.routines)[number];
  const next = await mount({ ...data, routines: [failed, ...rest] });
  expect(next.ui.getByRole("button", { name: t("routines") }).props.accessibilityValue).toEqual({
    text: t("routinesFailedOne"),
  });
  await next.ui.unmount();
});

test("the latest chats come first, each with what it asks for; routines' runs stay out", async () => {
  const data = inboxFixtures();
  const now = (state: string, unread: number) => ({
    ...data,
    threads: data.threads.map((thread) =>
      thread.id === "group"
        ? { ...thread, state, unread, updated_at: "2999-01-01T00:00:00Z" }
        : { ...thread, unread: 0, state: "idle" },
    ),
  });
  for (const [state, unread, mark] of [
    ["input-required", 0, "waitsForYou"],
    ["working", 0, "stateRunning"],
    ["failed", 0, "inboxFailed"],
    ["idle", 2, "unread"],
    ["idle", 0, undefined],
  ] as const) {
    const { ui, openChat } = await mount(now(state, unread) as Workspace);
    const row = ui.getByRole("button", { name: "Launch team" });
    expect(row.props.accessibilityValue?.text).toBe(mark && t(mark));
    expect(ui.queryByRole("button", { name: "Daily review" })).toBeNull();
    await fireEvent.press(row);
    expect(openChat).toHaveBeenCalledWith(expect.objectContaining({ id: "group" }));
    await ui.unmount();
  }
});

test("a search and a new chat start from the menu", async () => {
  const { ui, search, newChat } = await mount(inboxFixtures());
  await fireEvent.press(ui.getByRole("button", { name: t("searchChats") }));
  expect(search).toHaveBeenCalledTimes(1);
  await fireEvent.press(ui.getByRole("button", { name: t("newChat") }));
  expect(newChat).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

test("a recent chat stands for the sessions under it, and a task's work carries the tasks icon", async () => {
  const data = inboxFixtures();
  const { ui } = await mount({ ...data, threads: data.threads.filter((item) => !item.routine_id) });
  const chat = ui.getByRole("button", { name: "Launch planning" });
  // The session under it is the one that failed.
  expect(chat.props.accessibilityValue).toEqual(expect.objectContaining({ text: t("inboxFailed") }));
  expect(ui.queryByRole("button", { name: "Research sources" })).toBeNull();
  expect(within(chat).queryByTestId("task-mark")).toBeNull();
  expect(within(ui.getByRole("button", { name: "Prepare launch" })).getByTestId("task-mark")).toBeVisible();
  await ui.unmount();
});
