import { render, within } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MenuContext, Page, PageHead, PillTabs, TopBar } from "../src/ui/kit";

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };

test("a page's title and buttons float outside the box its content is in", async () => {
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <MenuContext.Provider value={jest.fn()}>
        <Page>
          <TopBar title="Files" actions={[{ icon: "Plus", label: "Add", onPress: jest.fn() }]} />
          <Text>The list</Text>
        </Page>
      </MenuContext.Provider>
    </SafeAreaProvider>,
  );
  const box = ui.getByTestId("page-box");
  expect(within(box).getByText("The list")).toBeVisible();
  expect(within(box).queryByText("Files")).toBeNull();
  expect(within(box).queryAllByRole("button")).toEqual([]);
  // Each button has its own background, and nothing behind them all.
  const back = (node: { props: { style?: unknown } } | null) =>
    (StyleSheet.flatten(node?.props.style as object | undefined) as { backgroundColor?: string })?.backgroundColor;
  const buttons = ui.getAllByRole("button");
  expect(buttons).toHaveLength(2);
  for (const button of buttons) expect(back(button)).toBeTruthy();
  expect(back(ui.getByRole("header", { name: "Files" }).parent)).toBeUndefined();
  await ui.unmount();
});

test("the shadow under a page's lists hangs below them, never over the open one", async () => {
  const ui = await render(
    <PageHead>
      <Text>Lists</Text>
    </PageHead>,
  );
  const shade = ui.getByTestId("fade-under");
  expect(StyleSheet.flatten(shade.props.style)).toEqual(expect.objectContaining({ position: "absolute", top: "100%" }));
  // React Native measures that 100% without the parent's own padding: any there would pull the shadow up over the lists.
  const box = StyleSheet.flatten(shade.parent?.props.style) as Record<string, unknown>;
  expect(Object.keys(box).filter((key) => key.startsWith("padding"))).toEqual([]);
  expect(within(shade.parent as never).getByText("Lists")).toBeTruthy();
  await ui.unmount();
});

test("the open list's pill grows with the phone's text size instead of cutting it", async () => {
  const ui = await render(<PillTabs value="a" options={[{ value: "a", label: "Direct" }]} onChange={jest.fn()} />);
  const pill = StyleSheet.flatten(ui.getByRole("tab").props.style) as Record<string, unknown>;
  expect(pill).toEqual(expect.objectContaining({ minHeight: 34 }));
  expect(pill.height).toBeUndefined();
  await ui.unmount();
});
