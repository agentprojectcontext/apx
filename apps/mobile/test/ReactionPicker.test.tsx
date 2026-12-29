import { fireEvent, render } from "@testing-library/react-native";
import { t } from "../src/i18n";
import type { ApxClient, Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);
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
