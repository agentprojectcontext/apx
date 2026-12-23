import { render, waitFor, within } from "@testing-library/react-native";
import { Animated, StyleSheet, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MenuContext, Page, PageView, TopBar } from "../src/ui/kit";
import { MOVE } from "../src/ui/motion";

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const page = (on: boolean, hidden = false, from: -1 | 0 | 1 = 1) => (
  <SafeAreaProvider initialMetrics={metrics}>
    <MenuContext.Provider value={jest.fn()}>
      <PageView on={on} hidden={hidden} from={from}>
        <Page>
          <TopBar title="Tasks" />
          <Text>The list</Text>
        </Page>
      </PageView>
    </MenuContext.Provider>
  </SafeAreaProvider>
);
type Ui = Awaited<ReturnType<typeof render>>;
type Style = { opacity?: number; transform?: { translateX: number }[] };
/** What is in the box, as it is drawn now. */
const content = (ui: Ui) =>
  StyleSheet.flatten(ui.getByText("The list", { includeHiddenElements: true }).parent?.props.style) as Style;

let timing: jest.SpyInstance;
/** Each move is held at its start, so where the content comes from can be read. */
beforeEach(() => {
  timing = jest
    .spyOn(Animated, "timing")
    .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as never);
});
afterEach(() => timing.mockRestore());

test("a page's content fades in with a short slide to the left, off the JS thread", async () => {
  const ui = await render(page(false, true));
  expect(timing).not.toHaveBeenCalled();
  await ui.rerender(page(true));
  expect(timing).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ toValue: 1, duration: MOVE.page, useNativeDriver: true }),
  );
  expect(content(ui).opacity).toBe(0);
  const from = content(ui).transform?.[0]?.translateX ?? 0;
  expect(from).toBeGreaterThan(0);
  expect(from).toBeLessThanOrEqual(32);
  await ui.unmount();
});

test("back on screen because the page over it closed, it comes from the other side", async () => {
  const ui = await render(page(true, false, 0));
  // The first one shown is there from the start.
  expect(timing).not.toHaveBeenCalled();
  await ui.rerender(page(false, false, 0));
  await ui.rerender(page(true, false, 0));
  expect(timing).toHaveBeenCalledTimes(1);
  expect(content(ui).transform?.[0]?.translateX).toBeLessThan(0);
  await ui.unmount();
});

test("the box and the menu's button stay where they are while the content moves", async () => {
  const ui = await render(page(false, true));
  await ui.rerender(page(true));
  for (let node = ui.getByTestId("page-box") as typeof ui.root; node; node = node?.parent as typeof ui.root) {
    const style = StyleSheet.flatten(node.props.style) as Style | undefined;
    expect(style?.opacity ?? 1).toBe(1);
    expect(style?.transform).toBeUndefined();
  }
  expect(ui.getByRole("button")).toBeVisible();
  expect(within(ui.getByTestId("page-box")).queryByRole("button")).toBeNull();
  await ui.unmount();
});

test("it ends in place", async () => {
  timing.mockRestore();
  const ui = await render(page(false, true));
  await ui.rerender(page(true));
  await waitFor(() => expect(content(ui)).toMatchObject({ opacity: 1, transform: [{ translateX: 0 }] }));
  await ui.unmount();
});
