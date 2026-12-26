import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Animated, Text, View } from "react-native";
import { t } from "../src/i18n";
import { Drawer, SwipeRow, useDrawer } from "../src/ui/kit";
import { glide } from "../src/ui/motion";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

// The app listens once, when it starts.
const heard = [
  ...(jest.mocked(AccessibilityInfo.addEventListener).mock.calls as unknown as Array<[string, (on: boolean) => void]>),
];
const onReduceMotion = (on: boolean) => {
  for (const [name, take] of heard) if (name === "reduceMotionChanged") take(on);
};

function Screen() {
  const drawer = useDrawer();
  return (
    <>
      <View testID="behind" {...drawer.swipe} />
      <Drawer control={drawer}>
        <Text>The menu</Text>
      </Drawer>
    </>
  );
}

/** A finger at `x`, `y` that came down at `x0`, `y0`, `ms` after its last move, as the touch system reports it. */
let clock = 1000;
const finger = (x0: number, y0: number, x: number, y: number, from = { x: x0, y: y0 }, ms = 200) => {
  const before = clock;
  clock += ms;
  const touch = {
    touchActive: true,
    startPageX: x0,
    startPageY: y0,
    startTimeStamp: 1000,
    currentPageX: x,
    currentPageY: y,
    currentTimeStamp: clock,
    previousPageX: from.x,
    previousPageY: from.y,
    previousTimeStamp: before,
  };
  return {
    nativeEvent: { touches: [touch], timestamp: clock },
    touchHistory: {
      touchBank: [touch],
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: clock,
    },
  };
};

type Handlers = Record<string, (event: unknown) => unknown>;
/** Whether a drag from one point to another is taken; when it is, the finger goes there and lifts. */
const drag = async (on: Handlers, [x0, y0]: [number, number], [x1, y1]: [number, number], ms = 200) => {
  on.onStartShouldSetResponderCapture?.({ ...finger(x0, y0, x0, y0), nativeEvent: { touches: [{}] } });
  const half = { x: x0 + (x1 - x0) / 2, y: y0 + (y1 - y0) / 2 };
  const moved = finger(x0, y0, half.x, half.y, undefined, ms);
  on.onMoveShouldSetResponderCapture?.(moved);
  const taken = Boolean(on.onMoveShouldSetResponder?.(moved));
  if (taken)
    await act(async () => {
      on.onResponderGrant?.(finger(half.x, half.y, half.x, half.y, undefined, ms));
      on.onResponderMove?.(finger(half.x, half.y, half.x + (x1 - x0), half.y, half, ms));
      on.onResponderRelease?.(finger(half.x, half.y, half.x + (x1 - x0), half.y, undefined, ms));
    });
  return taken;
};

test("a swipe to the right brings the menu; up or down stays with the list", async () => {
  const ui = await render(<Screen />);
  const behind = () => ui.getByTestId("behind").props as Handlers;
  expect(await drag(behind(), [60, 400], [70, 700])).toBe(false);
  expect(await drag(behind(), [60, 400], [72, 400])).toBe(false);
  expect(ui.queryByText("The menu")).toBeNull();
  expect(await drag(behind(), [60, 400], [330, 410])).toBe(true);
  expect(ui.getByText("The menu")).toBeVisible();
  await ui.unmount();
});

test("a swipe to the left is taken from the row under the finger, so it opens nothing", async () => {
  const ui = await render(<Screen />);
  const behind = () => ui.getByTestId("behind").props as Handlers;
  expect(await drag(behind(), [300, 400], [80, 400])).toBe(true);
  expect(ui.queryByText("The menu")).toBeNull();
  await ui.unmount();
});

test("a swipe let go before halfway leaves the menu closed; a tap outside closes an open one", async () => {
  const ui = await render(<Screen />);
  const behind = () => ui.getByTestId("behind").props as Handlers;
  // Slow, so only how far it went counts.
  expect(await drag(behind(), [60, 400], [140, 400], 2000)).toBe(true);
  await waitFor(() => expect(ui.queryByText("The menu")).toBeNull());
  await drag(behind(), [60, 400], [330, 400]);
  expect(ui.getByText("The menu")).toBeVisible();
  await fireEvent.press(ui.getByLabelText(t("close")));
  await waitFor(() => expect(ui.queryByText("The menu")).toBeNull());
  await ui.unmount();
});

test("whoever asked the phone for no animations gets every move at once, from the moment they ask", async () => {
  const timing = jest.spyOn(Animated, "timing");
  const duration = () => {
    glide(new Animated.Value(0), 1, 200);
    return timing.mock.calls.at(-1)?.[1].duration;
  };
  expect(duration()).toBe(200);
  onReduceMotion(true);
  expect(duration()).toBe(0);
  onReduceMotion(false);
  expect(duration()).toBe(200);
  timing.mockRestore();
});

test("a row slides open to the left, and the menu cannot take that swipe from it halfway", async () => {
  const onOpen = jest.fn();
  const row = (open: boolean) => (
    <SwipeRow open={open} onOpen={onOpen} actions={[{ icon: "Archive", label: "Drop", onPress: jest.fn() }]}>
      <Text>An idea</Text>
    </SwipeRow>
  );
  const ui = await render(row(false));
  const on = () => ui.root as unknown as { props: Handlers };
  // To the right it is the menu's.
  expect(await drag(on().props, [60, 400], [260, 404])).toBe(false);
  expect(on().props.onResponderTerminationRequest?.(finger(300, 400, 200, 400))).toBe(false);
  expect(await drag(on().props, [300, 400], [200, 404])).toBe(true);
  expect(onOpen).toHaveBeenLastCalledWith(true);
  await ui.rerender(row(true));
  expect(await drag(on().props, [100, 400], [220, 404])).toBe(true);
  expect(onOpen).toHaveBeenLastCalledWith(false);
  await ui.unmount();
});
