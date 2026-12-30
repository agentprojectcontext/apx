import { fireEvent, render, within } from "@testing-library/react-native";
import { View as Box, type View } from "react-native";
import { t } from "../src/i18n";
import type { ApxClient, Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";
import { reactionPosition, useQuickReactions } from "../src/ui/QuickReactions";

jest.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  getItem: () => null,
  setItemAsync: jest.fn(async () => {}),
}));
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);
const view = { width: 380, height: 500, left: 10, top: 70 };
test("the emoji row flips under the first message and clamps to both sides", () => {
  expect(reactionPosition(view, { ...view, height: 40 }, 12, 74)).toEqual({ left: 12, top: 46, width: 296 });
  expect(reactionPosition(view, { ...view, top: 530, height: 40 }, 389, 557)).toEqual({
    left: 72,
    top: 398,
    width: 296,
  });
  expect(reactionPosition({ ...view, width: 290 }, { ...view, top: -400, height: 1800 }, 201, 300)).toEqual({
    left: 12,
    width: 266,
    top: 154,
  });
  expect(reactionPosition({ ...view, height: 55 }, view, 10, 100)).toBeUndefined();
});
const answer: Message = {
  id: "one",
  thread_id: "chat",
  seq: 1,
  created_at: "2026-01-01T00:00:00Z",
  author: { kind: "agent", id: "agent" },
  parts: [{ type: "text", text: "Answer" }],
};
const viewport = { current: { measure: (cb: Parameters<View["measure"]>[0]) => cb(0, 0, 380, 500, 10, 70) } as View };
const tap = { nativeEvent: { pageX: 90, pageY: 100 }, currentTarget: viewport.current };
function Chat({ client }: { client: ApxClient }) {
  const reactions = useQuickReactions(viewport, "chat");
  return (
    <Box testID="chat" onTouchStart={reactions.close} onTouchMove={reactions.close}>
      <ChatMessage
        quickReact={reactions.open}
        thread={{ kind: "agent", agent_ids: ["agent"] }}
        runState="working"
        message={{
          ...answer,
          reactions: [{ by: "owner", emoji: "👍" }],
          parts: [
            ...answer.parts,
            { type: "notice", level: "info", code: "memory.saved", text: "Saved" },
            { type: "plan", steps: [{ step: "Check", state: "doing" }] },
          ],
        }}
        agents={[]}
        client={client}
        respond={async () => {}}
      />
      {reactions.bubble}
    </Box>
  );
}
test("a tap only reveals reactions, movement and outside taps dismiss for free", async () => {
  const call = jest.fn(async () => ({ ok: true }));
  const ui = await render(<Chat client={{ call } as unknown as ApxClient} />);
  const show = () => fireEvent.press(ui.getByText("Answer"), tap);
  for (const action of ["touchStart", "touchMove"]) {
    await show();
    expect(within(ui.getByTestId("quick-reactions")).getAllByRole("button")).toHaveLength(14);
    const row = ui.getByTestId("reaction-strip");
    await fireEvent(row, "layout", { nativeEvent: { layout: { width: 284 } } });
    await fireEvent(row, "contentSizeChange", 616, 48);
    expect(ui.getByTestId("fade-right")).toBeTruthy();
    expect(ui.queryByTestId("fade-left")).toBeNull();
    await fireEvent.scroll(row, { nativeEvent: { contentOffset: { x: 332, y: 0 } } });
    expect(ui.getByTestId("fade-left")).toBeTruthy();
    expect(ui.queryByTestId("fade-right")).toBeNull();
    expect(ui.queryByText(t("copyText"))).toBeNull();
    await fireEvent(ui.getByTestId("chat"), action);
    expect(ui.queryByTestId("quick-reactions")).toBeNull();
  }
  expect(call).not.toHaveBeenCalled();
  const badge = ui.getByTestId("text-reaction");
  expect(badge).toHaveStyle({ position: "absolute", left: 6, bottom: 0 });
  await fireEvent.press(badge, tap);
  await fireEvent.press(ui.getByRole("button", { name: `${t("reactAnswer")} ❤️` }));
  expect(call).toHaveBeenCalledWith("threads.react", { thread: "chat", message: "one", emoji: "❤️" });
  expect(ui.queryByTestId("quick-reactions")).toBeNull();
});
