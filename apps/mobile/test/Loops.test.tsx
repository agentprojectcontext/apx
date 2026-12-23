import { act, render } from "@testing-library/react-native";
import { Animated } from "react-native";
import { Spinner } from "../src/ui/kit";

test("a spinner asks for no frames in tests, so what shows one settles on any computer", async () => {
  jest.useFakeTimers();
  const frames = jest.spyOn(globalThis, "requestAnimationFrame");
  const ui = await render(<Spinner size={14} />);
  await act(async () => jest.advanceTimersByTime(2000));
  expect(frames).not.toHaveBeenCalled();
  await ui.unmount();
  jest.useRealTimers();
});

test("a move that ends still gets where it was going", async () => {
  jest.useFakeTimers();
  const value = new Animated.Value(0);
  const ended = jest.fn();
  Animated.timing(value, { toValue: 1, duration: 200, useNativeDriver: true }).start(ended);
  await act(async () => jest.advanceTimersByTime(400));
  expect(ended).toHaveBeenCalledWith({ finished: true });
  expect(JSON.stringify(value)).toBe("1");
  jest.useRealTimers();
});
