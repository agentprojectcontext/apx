import { render, within } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { MenuContext, Page, TopBar } from "../src/ui/kit";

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
