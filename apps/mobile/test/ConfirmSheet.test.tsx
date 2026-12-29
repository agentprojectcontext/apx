import { act, fireEvent, render } from "@testing-library/react-native";
import { Alert } from "react-native";
import { ConfirmSheet, confirmation } from "../src/ui/ConfirmSheet";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});
test.each(["back", "cancel", "confirm"])("an APX confirmation resolves once on %s", async (action) => {
  jest.useFakeTimers();
  const native = jest.spyOn(Alert, "alert");
  const cancel = jest.fn(),
    accept = jest.fn();
  const ui = await render(<ConfirmSheet />);
  const ask = () =>
    confirmation.ask("Delete chat?", "Only this chat", [
      { text: "Cancel", style: "cancel", onPress: cancel },
      { text: "Delete", style: "destructive", onPress: accept },
    ]);
  await act(async () => {
    ask();
  });
  expect(native).not.toHaveBeenCalled();
  expect(ui.getByText("Only this chat")).toBeVisible();
  const button = ui.getByRole("button", { name: "Delete" });
  if (action === "back") await fireEvent(button, "requestClose");
  else if (action === "cancel") await fireEvent.press(ui.getByRole("button", { name: "Cancel" }));
  else await fireEvent.press(button);
  if (action !== "confirm") await fireEvent.press(button);
  await act(() => jest.runAllTimersAsync());
  expect(accept).toHaveBeenCalledTimes(action === "confirm" ? 1 : 0);
  expect(cancel).toHaveBeenCalledTimes(action === "confirm" ? 0 : 1);
  expect(ui.queryByText("Only this chat")).toBeNull();
});
