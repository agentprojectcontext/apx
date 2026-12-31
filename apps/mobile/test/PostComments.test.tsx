// One of the owner's posts on the phone: each comment with its own reply hanging from it, never one after another.
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import { t } from "../src/i18n";
import type { ApxClient, Message } from "../src/protocol";
import { PostComments } from "../src/ui/chat/PostComments";

jest.mock("../src/chat/mediaFiles", () => ({}));

const said = (id: string, name: string, text: string, parent?: string) =>
  ({
    id: `m${id}`,
    author: { kind: "person", id: `per_${name}`, name, channel: "ig" },
    parts: [{ type: "text", text: `[Reel 911 · #${id}${parent ? ` ↳ #${parent}` : ""}]\n${text}` }],
  }) as never as Message;
const messages = [
  said("11", "@ana", "Is it on phones?"),
  said("12", "@leo", "More tracks!"),
  said("15", "@mia", "I think so", "11"),
  { id: "r1", author: { kind: "agent", id: "a" }, parts: [{ type: "text", text: "Soon!" }] } as never as Message,
];
const suggestions = [
  { id: "s3", comment: "15", text: "Thanks for helping!", state: "pending" },
  { id: "s2", comment: "12", text: "Soon!", state: "sent", message_id: "r1" },
  { id: "s1", comment: "11", text: "Android or iPhone?", state: "pending" },
];

async function show(publishes = true) {
  const call = jest.fn(async (method: string) =>
    method === "contacts.suggestions.list" ? { suggestions } : { delivery: {} },
  );
  const ui = await render(
    <PostComments
      client={{ call } as never as ApxClient}
      thread="th"
      messages={messages}
      agent="Nora"
      publishes={publishes}
    />,
  );
  await waitFor(() => expect(ui.getByText("Android or iPhone?")).toBeTruthy());
  return { ui, call };
}

test("a reply hangs from its comment, and so does who answers it", async () => {
  const { ui } = await show();
  const ana = within(ui.getByTestId("comment-11"));
  expect(ana.getByText("Android or iPhone?")).toBeTruthy();
  expect(within(ana.getByTestId("comment-15")).getByText("Thanks for helping!")).toBeTruthy();
  expect(ana.queryByText("Soon!")).toBeNull();
  expect(within(ui.getByTestId("comment-12")).getByText("Soon!")).toBeTruthy();
  expect(ui.queryByText(/Reel 911/)).toBeNull();
});

test("each one is published, edited or dropped on its own", async () => {
  const { ui, call } = await show();
  const mia = within(ui.getByTestId("comment-15"));
  await act(async () => fireEvent.press(mia.getByText(t("postEdit"))));
  await act(async () => fireEvent.changeText(mia.getByLabelText(t("postReply")), "Thank you, Mia"));
  await act(async () => fireEvent.press(mia.getByText(t("postPublish"))));
  expect(call).toHaveBeenCalledWith("contacts.suggestions.send", { id: "s3", text: "Thank you, Mia" });
  const ana = within(ui.getByTestId("comment-11"));
  await act(async () => fireEvent.press(ana.getAllByText(t("postDrop"))[0] as never));
  expect(call).toHaveBeenCalledWith("contacts.suggestions.discard", { id: "s1" });
});

test("without the key to publish it says so and publishes nothing", async () => {
  const { ui, call } = await show(false);
  expect(ui.getByText(t("postNoKey"))).toBeTruthy();
  await act(async () => fireEvent.press(within(ui.getByTestId("comment-15")).getByText(t("postPublish"))));
  expect(call).not.toHaveBeenCalledWith("contacts.suggestions.send", expect.anything());
});
