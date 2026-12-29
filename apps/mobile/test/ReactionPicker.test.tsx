import { fireEvent, render } from "@testing-library/react-native";
import { t } from "../src/i18n";
import type { ApxClient, Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";

jest.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  getItem: () => "😢,🔥,😢",
  setItemAsync: jest.fn(async () => {}),
}));
jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);
test.each([false, true])("the first-reaction note only explains on request: %s", async (explain) => {
  const call = jest.fn(async () => ({ ok: true }));
  const message: Message = {
    id: "first",
    thread_id: "chat",
    seq: 1,
    created_at: "2026-01-01T00:00:00Z",
    author: { kind: "agent", id: "agent" },
    parts: [{ type: "text", text: "Text" }],
  };
  const show = (guide?: { name: string; explained: boolean }) => (
    <ChatMessage
      message={{ ...message, reactions: [{ by: "owner", emoji: "👍", guide }] }}
      agents={[]}
      client={{ call } as unknown as ApxClient}
      respond={async () => {}}
      thread={{ kind: "agent", agent_ids: ["agent"] }}
    />
  );
  const ui = await render(show({ name: "Acme", explained: false }));
  expect(ui.getByText("Acme")).toBeTruthy();
  expect(ui.getByText(t("reactionIntro"))).toBeTruthy();
  expect(ui.queryByText(t("reactionThumbs"))).toBeNull();
  await fireEvent.press(ui.getByText(t(explain ? "reactionYes" : "reactionNo")));
  expect(call).toHaveBeenCalledWith("threads.reaction_guide", { thread: "chat", message: "first", explain });
  await ui.rerender(show(explain ? { name: "Acme", explained: true } : undefined));
  expect(ui.queryByText(t("reactionIntro"))).toBeNull();
  expect(!!ui.queryByText(t("reactionThumbs"))).toBe(explain);
  expect(!!ui.queryByText(t("reactionOther"))).toBe(explain);
});

test("long press on an answer changes or removes only my reaction", async () => {
  const call = jest.fn(async () => ({ ok: true }));
  const message: Message = {
    id: "answer",
    thread_id: "chat",
    seq: 1,
    created_at: "2026-01-01T00:00:00Z",
    author: { kind: "agent", id: "agent" },
    parts: [{ type: "text", text: "Answer" }],
    reactions: [{ by: "owner", emoji: "👍" }],
  };
  const ui = await render(
    <ChatMessage
      thread={{ kind: "agent", agent_ids: ["agent"] }}
      agents={[]}
      message={message}
      client={{ call } as unknown as ApxClient}
      respond={async () => {}}
    />,
  );
  for (const emoji of ["❤️", "👍"]) {
    await fireEvent(ui.getByText("Answer"), "longPress");
    await fireEvent.press(
      ui.getByRole("button", { name: `${emoji === "👍" ? t("removeReaction") : t("reactAnswer")} ${emoji}` }),
    );
    expect(call).toHaveBeenLastCalledWith("threads.react", {
      thread: "chat",
      message: "answer",
      emoji: emoji === "👍" ? null : emoji,
    });
  }
  expect(call).toHaveBeenCalledTimes(2);
});
