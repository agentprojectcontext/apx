import { act, renderHook } from "@testing-library/react-native";
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { useAnswerVisibility } from "../src/chat/answerVisibility";

test("a small scroll offers the latest message until the inverted list reaches zero", async () => {
  const scrollToOffset = jest.fn();
  const list = { current: { scrollToOffset } as unknown as FlatList<unknown> };
  const { result } = await renderHook(() => useAnswerVisibility(list));
  const scroll = async (y: number, height = 1200) => {
    await act(async () => {
      result.current.onScroll({
        nativeEvent: { contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: 500 } },
      } as NativeSyntheticEvent<NativeScrollEvent>);
    });
    return result.current.showLatest;
  };
  expect(await scroll(0)).toBe(false);
  result.current.onScrollBeginDrag();
  expect(await scroll(6)).toBe(true);
  expect(await scroll(180)).toBe(true);
  expect(await scroll(5, 1300)).toBe(true);
  expect(scrollToOffset).not.toHaveBeenCalled();
  await act(async () => result.current.goToLatest());
  expect(result.current.showLatest).toBe(false);
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
  expect(await scroll(0)).toBe(false);
  expect(await scroll(-10)).toBe(false);
  expect(await scroll(12, 400)).toBe(false);
});

test("the shortcut expires three seconds after the last manual movement and returns on drag", async () => {
  jest.useFakeTimers();
  try {
    const { result } = await renderHook(() => useAnswerVisibility({ current: null }));
    const move = (y: number) =>
      result.current.onScroll({
        nativeEvent: { contentOffset: { y }, contentSize: { height: 900 }, layoutMeasurement: { height: 400 } },
      } as NativeSyntheticEvent<NativeScrollEvent>);
    await act(async () => move(4));
    expect(result.current.showLatest).toBe(false);
    await act(async () => {
      result.current.onScrollBeginDrag();
      move(8);
    });
    expect(result.current.showLatest).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(2500);
      move(6);
      jest.advanceTimersByTime(1000);
    });
    expect(result.current.showLatest).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(result.current.showLatest).toBe(false);
    await act(async () => {
      result.current.onScrollBeginDrag();
      move(3);
    });
    expect(result.current.showLatest).toBe(true);
    await act(async () => move(0));
    expect(result.current.showLatest).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});
