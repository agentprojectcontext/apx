import { act, fireEvent, render } from "@testing-library/react-native";
import { t } from "../src/i18n";
import type { ApxClient, Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";
import { confirmation } from "../src/ui/ConfirmSheet";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

const DRAFT =
  "Here it is:\n\n```email\nTo: team@example.com\nSubject: Pre-approval inquiry\n\nHello team,\nCould you confirm?\n```";

const message = (author: Message["author"], text: string) =>
  ({
    id: "msg_1",
    thread_id: "th_1",
    seq: 1,
    author,
    created_at: "2026-10-21T15:00:00.000Z",
    parts: [{ type: "text", text }],
  }) as unknown as Message;

/** A client whose mail routes are `routes`, recording what is sent. */
function fakeClient(routes: Array<{ kind: string; id: string; label: string; address?: string }>) {
  const sent: unknown[] = [];
  const call = jest.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "mail.routes") return { routes, sent: [] };
    if (method === "mail.discard") return { key: params.key, via: "", discarded: true, at: "2026-12-16" };
    if (method === "mail.send") {
      sent.push(params);
      return { key: params.key, at: "2026-10-21T15:00:05.000Z", via: "user@example.com" };
    }
    throw new Error(method);
  });
  return { client: { call } as unknown as ApxClient, sent };
}

const agent = { kind: "agent", id: "roby" } as Message["author"];

beforeEach(() => jest.useFakeTimers());
/** The countdown ticks once a second, each tick after the card shows the last one. */
const seconds = async (n: number) => {
  for (let i = 0; i < n; i++) await act(async () => jest.advanceTimersByTime(1000));
};
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});
function dialogs() {
  const spy = jest.spyOn(confirmation, "ask").mockImplementation(() => {});
  return async (index: number) => {
    const buttons = spy.mock.calls.at(-1)?.[2];
    expect(buttons?.[index]).toBeTruthy();
    await act(async () => {
      buttons?.[index]?.onPress?.();
    });
  };
}

test("an agent's email draft is a card the owner sends from their Gmail, with seconds to undo", async () => {
  const { client, sent } = fakeClient([{ kind: "gmail", id: "gmail", label: "Gmail", address: "user@example.com" }]);
  const ui = await render(
    <ChatMessage message={message(agent, DRAFT)} agents={[]} client={client} respond={async () => {}} />,
  );
  expect(ui.getByText("Pre-approval inquiry")).toBeTruthy();
  expect(ui.getByText("team@example.com")).toBeTruthy();
  const choose = dialogs();
  await act(async () => fireEvent.press(await ui.findByText(t("mailSend"))));
  await choose(0);
  await seconds(6);
  expect(sent).toEqual([]);
  await act(async () => fireEvent.press(await ui.findByText(t("mailSend"))));
  await choose(1);
  expect(await ui.findByText(t("mailSendingIn", { n: 5 }))).toBeTruthy();
  await act(async () => fireEvent.press(ui.getByText(t("mailUndo"))));
  await seconds(6);
  expect(sent).toEqual([]);

  await act(async () => fireEvent.press(await ui.findByText(t("mailSend"))));
  await choose(1);
  await seconds(6);
  expect(sent).toEqual([
    expect.objectContaining({
      route: { kind: "gmail", id: "gmail" },
      to: ["team@example.com"],
      subject: "Pre-approval inquiry",
      body: "Hello team,\nCould you confirm?",
    }),
  ]);
  expect(await ui.findByText(t("mailSent", { from: "user@example.com" }))).toBeTruthy();
});

test("discard keeps the card and only disables it after confirmation", async () => {
  const choose = dialogs();
  const { client, sent } = fakeClient([{ kind: "gmail", id: "gmail", label: "Gmail" }]);
  const ui = await render(
    <ChatMessage message={message(agent, DRAFT)} agents={[]} client={client} respond={async () => {}} />,
  );
  await fireEvent.press(await ui.findByText(t("mailDiscard")));
  await choose(0);
  expect(ui.getByText(t("mailSend"))).toBeTruthy();
  await fireEvent.press(ui.getByText(t("mailDiscard")));
  await choose(1);
  expect(await ui.findByText(t("mailDiscarded"))).toBeTruthy();
  expect(ui.queryByText(t("mailSend"))).toBeNull();
  expect(ui.getByText(/Hello team/)).toBeTruthy();
  expect(sent).toEqual([]);
});

test("with nothing connected the draft only opens in a mail app; a mail on the email channel shows as a card", async () => {
  const { client } = fakeClient([]);
  const ui = await render(
    <ChatMessage message={message(agent, DRAFT)} agents={[]} client={client} respond={async () => {}} />,
  );
  expect(await ui.findByText(t("mailOpen"))).toBeTruthy();
  expect(ui.queryByText(t("mailSend"))).toBeNull();

  const received = await render(
    <ChatMessage
      message={message({ kind: "person", id: "p1", name: "Northwind", channel: "email" }, "[subject: Invoice]\nPaid.")}
      agents={[]}
      mailChannels={new Set(["email"])}
      respond={async () => {}}
    />,
  );
  expect(received.getByText("Invoice")).toBeTruthy();
  expect(received.getByText("Northwind")).toBeTruthy();
  expect(received.getByText("Paid.")).toBeTruthy();
});
