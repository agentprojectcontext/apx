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
  expect(await scroll(6)).toBe(true);
  expect(await scroll(180)).toBe(true);
  expect(await scroll(5, 1300)).toBe(true);
  expect(scrollToOffset).not.toHaveBeenCalled();
  result.current.goToLatest();
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
  expect(await scroll(0)).toBe(false);
  expect(await scroll(-10)).toBe(false);
  expect(await scroll(12, 400)).toBe(false);
});
