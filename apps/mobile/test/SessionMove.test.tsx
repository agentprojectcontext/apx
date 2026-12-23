import { act, fireEvent, render } from "@testing-library/react-native";
import * as Crypto from "expo-crypto";
import { threadContext } from "../src/hooks/chatSelectors";
import { inboxTree } from "../src/hooks/inboxTree";
import type { Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { InboxRow } from "../src/pages/InboxRows";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { type ApxClient, ApxError, type Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";
import { CameFrom, formerLine, SessionMove } from "../src/ui/chat/SessionMove";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-crypto", () => ({ randomUUID: jest.fn() }));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

const session = (id: string, extra: Partial<Thread> = {}): Thread => ({
  id,
  kind: "chat",
  title: "Report sources",
  agent_ids: ["vera"],
  parent_id: "th_home",
  owner_writes: false,
  state: "completed",
  preview: "Found three sources.",
  unread: 0,
  updated_at: "2026-12-19T15:00:00.000Z",
  ...extra,
});
const made = session("th_mine", { parent_id: undefined, owner_writes: true, promoted_from: "th_d1" });

let keys = 0;
beforeEach(() => jest.mocked(Crypto.randomUUID).mockImplementation(() => `key-${++keys}`));
const press = (node: Parameters<typeof fireEvent.press>[0]) => act(async () => fireEvent.press(node));
const show = (thread: Thread, call: jest.Mock = jest.fn(), extra: object = {}) =>
  render(<SessionMove thread={thread} client={{ call } as unknown as ApxClient} onMade={jest.fn()} {...extra} />);

test("the button shows for a delegated session, not for the owner's own or one already moved", async () => {
  const delegated = await show(session("th_d0"));
  expect(delegated.getByRole("button", { name: t("sessionPromote") })).toBeTruthy();
  await act(async () => delegated.unmount());
  const own = await show(session("th_own", { parent_id: undefined }));
  expect(own.queryByText(t("sessionPromote"))).toBeNull();
  await act(async () => own.unmount());
  const moved = await show(session("th_moved", { moved_to: "th_mine" }), undefined, { openThread: jest.fn() });
  expect(moved.queryByText(t("sessionPromote"))).toBeNull();
  expect(moved.getByText(t("sessionMovedTo"))).toBeTruthy();
});

test("Make it my session asks the core with a key and opens the new session", async () => {
  const call = jest.fn(async () => made);
  const onMade = jest.fn();
  const ui = await show(session("th_d1"), call, { onMade });
  await press(ui.getByText(t("sessionPromote")));
  expect(call).toHaveBeenCalledWith("sessions.promote", { thread: "th_d1" }, expect.stringMatching(/^key-/));
  expect(onMade).toHaveBeenCalledWith(made);
});

test("a lost answer is retried with the same key; a refusal ends the attempt", async () => {
  const call = jest
    .fn()
    .mockRejectedValueOnce(new Error("socket closed"))
    .mockRejectedValueOnce(
      new ApxError({ code: "conflict", message: "busy", detail: { reason: "busy" }, retryable: false }),
    )
    .mockResolvedValueOnce(made);
  const onMade = jest.fn();
  const ui = await show(session("th_d2"), call, { onMade });
  await press(ui.getByText(t("sessionPromote")));
  expect(ui.getByText(t("sessionPromoteFailed"))).toBeTruthy();
  await press(ui.getByText(t("sessionPromote")));
  expect(ui.getByText(t("sessionPromoteBusy"))).toBeTruthy();
  expect(call.mock.calls[1][2]).toBe(call.mock.calls[0][2]);
  await press(ui.getByText(t("sessionPromote")));
  expect(call.mock.calls[2][2]).not.toBe(call.mock.calls[1][2]);
  expect(onMade).toHaveBeenCalledWith(made);
});

test("a moved session links to where it goes on, and the new one links back", async () => {
  const openThread = jest.fn();
  const moved = await show(session("th_d3", { moved_to: "th_mine" }), undefined, { openThread });
  await press(moved.getByRole("link", { name: t("sessionMovedTo") }));
  expect(openThread).toHaveBeenCalledWith("th_mine");
  await act(async () => moved.unmount());
  const back = await render(<CameFrom from="th_d3" openThread={openThread} />);
  await press(back.getByRole("link", { name: t("sessionCameFrom") }));
  expect(openThread).toHaveBeenLastCalledWith("th_d3");
});

test("lists and the chat's header call a session an agent opened Delegated", async () => {
  const data = inboxFixtures();
  const delegated = session("th_d4", { parent_id: "missing", project_id: undefined });
  expect(threadContext(delegated, data)).toBe(`${t("defaultProject")} · ${t("delegated")}`);
  expect(threadContext(session("th_own2", { parent_id: undefined }), data)).not.toContain(t("delegated"));
  const node = inboxTree([delegated], { routines: true })[0];
  if (!node) throw new Error("Expected a row");
  const row = await render(<InboxRow node={node} data={data} open={jest.fn()} />);
  expect(row.getByText(`${t("delegated")} ·`)).toBeTruthy();
});

test("a subthread card opens the session it went on in once the owner made it theirs", async () => {
  const message = {
    id: "msg_card",
    thread_id: "th_home",
    seq: 1,
    author: { kind: "agent", id: "roby" },
    created_at: "2026-12-19T15:00:00.000Z",
    parts: [{ type: "subthread", thread_id: "th_d5", agent_id: "vera", title: "Report sources", status: "completed" }],
  } as unknown as Message;
  const openThread = jest.fn();
  const ui = await render(
    <ChatMessage
      message={message}
      agents={[{ id: "vera", name: "Vera" }]}
      respond={async () => {}}
      openThread={openThread}
      movedTo={(id) => (id === "th_d5" ? "th_mine" : undefined)}
    />,
  );
  await press(ui.getByRole("button"));
  await press(ui.getByRole("link", { name: t("openSubthread", { name: "Vera" }) }));
  expect(openThread).toHaveBeenCalledWith("th_mine");
});

test("a chat kept to read says who it was with and goes on in a new one with the project's agent", async () => {
  expect(formerLine([{ name: "Vera", hat_name: "Revisión" }])).toBe(t("formerChat", { name: "Vera", hat: "Revisión" }));
  expect(formerLine([{ name: "Vera" }])).toBe(t("formerChatHat", { name: "Vera" }));
  expect(formerLine([{ name: "Vera" }, { name: "Lola" }])).toBe(t("formerChatMany"));
  const old = session("th_old", { parent_id: undefined, former: true });
  const call = jest.fn(async () => made);
  const onMade = jest.fn();
  const ui = await show(old, call, { onMade, goesOnWith: "Nilo" });
  await press(ui.getByRole("button", { name: t("formerGoOn", { name: "Nilo" }) }));
  expect(call).toHaveBeenCalledWith("sessions.promote", { thread: "th_old" }, expect.any(String));
  expect(onMade).toHaveBeenCalledWith(made);
  await act(async () => ui.unmount());
  const gone = await show(old);
  expect(gone.queryByRole("button")).toBeNull();
  await act(async () => gone.unmount());
  const moved = await show({ ...old, moved_to: "th_mine" }, undefined, { openThread: jest.fn() });
  expect(moved.getByText(t("formerMoved"))).toBeTruthy();
});
