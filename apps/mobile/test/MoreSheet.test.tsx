import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { emptyWorkspace, type Workspace } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { MoreSheet } from "../src/nav/MoreSheet";
import { SECTIONS } from "../src/nav/places";
import { inboxFixtures } from "../src/preview/inboxFixtures";

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const GB = 1024 ** 3;

const mount = async (data: Workspace, patch: Partial<React.ComponentProps<typeof MoreSheet>> = {}) => {
  const go = jest.fn();
  const onClose = jest.fn();
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <MoreSheet
        data={data}
        host="127.0.0.1"
        online
        go={go}
        onClose={onClose}
        freeSpace={jest.fn(async () => 2 * GB)}
        {...patch}
      />
    </SafeAreaProvider>,
  );
  return { ui, go, onClose };
};

test("with the disk almost full, More says how much is left and frees what APX rebuilds on its own", async () => {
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

test("every section, the settings and About are one tap from the sheet, which closes itself", async () => {
  const places = [...SECTIONS.map((section) => [section.id, t(section.label)]), ["settings", t("settings")]];
  for (const [id, name] of [...places, ["about", t("about")]]) {
    const { ui, go, onClose } = await mount(inboxFixtures());
    await act(async () => fireEvent.press(ui.getByRole("button", { name })));
    expect(go).toHaveBeenCalledWith(id);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await ui.unmount();
  }
});

test("a tile says how many there are, a failed routine in their place, and where the owner is now", async () => {
  const data = inboxFixtures();
  const { ui } = await mount(data, { current: "routines" });
  const tile = () => ui.getByRole("button", { name: t("routines") });
  expect(tile().props.accessibilityValue).toEqual({ text: "2" });
  expect(tile().props.accessibilityState).toEqual({ selected: true });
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
