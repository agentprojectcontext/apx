import { act, fireEvent, render } from "@testing-library/react-native";
import { useEffect, useState } from "react";
import { BackHandler, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { t } from "../src/i18n";
import { DocumentPage } from "../src/pages/DocumentPage";
import type { ApxClient } from "../src/protocol";
import { usePageStack } from "../src/ui/kit/PageStack";

jest.mock("../src/chat/mediaFiles", () => ({ mediaFile: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
let mounted = 0;
let unmounted = 0;
const client = {
  call: jest.fn(async () => ({ text: "Document body", binary: false, truncated: false })),
} as unknown as ApxClient;
function Conversation({ open, reply }: { open: () => void; reply: string }) {
  const [draft, setDraft] = useState("");
  useEffect(() => {
    mounted++;
    return () => {
      unmounted++;
    };
  }, []);
  return (
    <View>
      <TextInput accessibilityLabel="Draft" value={draft} onChangeText={setDraft} />
      <Text>{reply}</Text>
      <Pressable accessibilityRole="button" onPress={open}>
        <Text>Open document</Text>
      </Pressable>
    </View>
  );
}
function Harness({ reply }: { reply: string }) {
  const stack = usePageStack<{ kind: "document" }>();
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => stack.back());
    return () => sub.remove();
  }, [stack.back]);
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <View
        accessibilityElementsHidden={!!stack.top}
        importantForAccessibility={stack.top ? "no-hide-descendants" : "auto"}
      >
        <Conversation open={() => stack.push({ kind: "document" })} reply={reply} />
      </View>
      {stack.top ? (
        <DocumentPage
          client={client}
          back={stack.back}
          document={{
            kind: "file",
            recorded: { message: "msg_changes", part: 0 },
            thread: "chat_one",
            path: "report.md",
            scratch: true,
            title: "Report",
            format: "markdown",
          }}
        />
      ) : null}
    </SafeAreaProvider>
  );
}

test.each(["arrow", "system"])(
  "%s closes only the document and preserves the mounted draft as a reply arrives",
  async (exit) => {
    mounted = 0;
    unmounted = 0;
    let back: (() => boolean | null | undefined) | undefined;
    const listener = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_name, handler) => {
      back = () => handler({ type: "hardwareBackPress", timeStamp: 0 });
      return { remove: jest.fn() };
    });
    const ui = await render(<Harness reply="Working" />);
    try {
      await fireEvent.changeText(ui.getByLabelText("Draft"), "Unsent draft");
      await fireEvent.press(ui.getByRole("button", { name: "Open document" }));
      expect(await ui.findByText("Document body")).toBeVisible();
      expect(ui.queryByLabelText("Draft")).toBeNull();
      await ui.rerender(<Harness reply="Reply finished while reading" />);
      if (exit === "arrow") await fireEvent.press(ui.getByRole("button", { name: t("back") }));
      else
        await act(async () => {
          expect(back?.()).toBe(true);
        });
      expect(ui.getByLabelText("Draft")).toHaveDisplayValue("Unsent draft");
      expect(ui.getByText("Reply finished while reading")).toBeVisible();
      expect(mounted).toBe(1);
      expect(unmounted).toBe(0);
    } finally {
      await ui.unmount();
      listener.mockRestore();
    }
  },
);
