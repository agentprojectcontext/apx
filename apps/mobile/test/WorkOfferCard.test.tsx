import { act, fireEvent, render } from "@testing-library/react-native";
import * as Crypto from "expo-crypto";
import { t } from "../src/i18n";
import { type ApxClient, ApxError, type Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";

jest.mock("../src/chat/mediaFiles", () => ({}));

jest.mock("expo-crypto", () => ({ randomUUID: jest.fn() }));
jest.mock("../src/ui/media/VideoCarousel", () => ({ VideoCarousel: () => null }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

type Offer = Extract<Message["parts"][number], { type: "work_offer" }>;
const offer = (extra: Partial<Offer> = {}): Offer => ({
  type: "work_offer",
  offer_id: "off_1",
  kind: "session",
  title: "Route calls by country",
  agent_id: "roby",
  state: "offered",
  brief: "Pick the trunk by the number's country.",
  ...extra,
});
const message = (part: Offer) =>
  ({
    id: "msg_1",
    thread_id: "th_home",
    seq: 1,
    author: { kind: "agent", id: "roby" },
    created_at: "2026-12-19T15:00:00.000Z",
    parts: [part],
  }) as unknown as Message;
const projects = [{ id: "prj_1", name: "Northwind" }];
const agents = [
  { id: "roby", name: "Roby", kind: "secretary" as const },
  { id: "cody", name: "Cody", project_id: "prj_1", role: "developer" },
];

const show = (part: Offer, call: jest.Mock = jest.fn(async () => ({})), extra: object = {}) => {
  const client = { call } as unknown as ApxClient;
  return render(
    <ChatMessage
      message={message(part)}
      agents={agents}
      projects={projects}
      client={client}
      respond={async () => {}}
      {...extra}
    />,
  );
};
let keys = 0;
beforeEach(() => jest.mocked(Crypto.randomUUID).mockImplementation(() => `key-${++keys}`));
const press = (node: Parameters<typeof fireEvent.press>[0]) => act(async () => fireEvent.press(node));

test("a session card asks, opens its brief, and New session starts it", async () => {
  const call = jest.fn(async () => ({ part: offer({ state: "started", thread_id: "th_new" }), thread: "th_new" }));
  const openThread = jest.fn();
  const ui = await show(offer(), call, { openThread });
  expect(ui.getByText(t("workOfferSessionHeading"))).toBeTruthy();
  expect(ui.queryByText(t("workOfferHeading"))).toBeNull();
  expect(ui.getByText(t("workOfferAskNext"))).toBeTruthy();
  expect(ui.queryByText("Pick the trunk by the number's country.")).toBeNull();
  await press(ui.getByText(t("offerMore")));
  expect(ui.getByText("Pick the trunk by the number's country.")).toBeTruthy();
  await press(ui.getByText(t("workOfferNewSession")));
  expect(call).toHaveBeenCalledWith(
    "offers.answer",
    { thread: "th_home", message: "msg_1", offer: "off_1", choice: "start" },
    expect.any(String),
  );
  expect(ui.getByText(t("workOfferStartedSession"))).toBeTruthy();
  await press(ui.getByText(t("workOfferOpenSession")));
  expect(openThread).toHaveBeenCalledWith("th_new");
});

test("Don't ask again goes with the answer, and Do it here sends the owner's words", async () => {
  const call = jest.fn(async () => ({ part: offer({ state: "here" }), say: "Do it here." }));
  const send = jest.fn(async () => {});
  const ui = await show(offer(), call, { send });
  await press(ui.getByText(t("workOfferAskNext")));
  await press(ui.getByText(t("workOfferDontAsk")));
  await press(ui.getByText(t("workOfferHere")));
  expect(call).toHaveBeenCalledWith(
    "offers.answer",
    { thread: "th_home", message: "msg_1", offer: "off_1", choice: "here", deliver: true, remember: true },
    expect.any(String),
  );
  expect(send).toHaveBeenCalledWith("Do it here.");
  expect(ui.getByText(t("workOfferDoneHere"))).toBeTruthy();
});

test("setting and clearing a due date changes the heading and action together", async () => {
  const call = jest.fn();
  const ui = await show(offer(), call);
  await press(ui.getByText(t("defaultProject")));
  await press(ui.getByText(t("tkDue")));
  await press(ui.getByText(t("tomorrow")));
  await press(ui.getByText(t("save")));
  expect(ui.getByText(t("workOfferHeading"))).toBeTruthy();
  expect(ui.getByText(t("workOfferNewTask"))).toBeTruthy();
  await press(ui.getByText(t("tkDue")));
  await press(ui.getByText(t("dtClear")));
  expect(ui.getByText(t("workOfferSessionHeading"))).toBeTruthy();
  expect(ui.getByText(t("workOfferNewSession"))).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
});

test("a task card shows its project and description, and asks who does it when nobody is on it", async () => {
  const call = jest.fn(async (method: string) =>
    method === "tasks.get"
      ? { task: { id: "tsk_1", description: "Write the routing table." } }
      : { part: offer({ kind: "task", state: "started", thread_id: "th_task" }) },
  );
  const ui = await show(offer({ kind: "task", agent_id: undefined, project_id: "prj_1", task_id: "tsk_1" }), call);
  expect(ui.getByText(t("workOfferHeading"))).toBeTruthy();
  expect(ui.getByText("Northwind")).toBeTruthy();
  await press(ui.getByText(t("offerMore")));
  expect(ui.getByText("Write the routing table.")).toBeTruthy();
  await press(ui.getByText(t("workOfferNewTask")));
  expect(call).not.toHaveBeenCalledWith("offers.answer", expect.anything(), expect.anything());
  await press(ui.getByText("Cody"));
  expect(call).not.toHaveBeenCalledWith("offers.answer", expect.anything(), expect.anything());
  await press(ui.getByText(t("workOfferNewTask")));
  expect(call).toHaveBeenCalledWith(
    "offers.answer",
    {
      thread: "th_home",
      message: "msg_1",
      offer: "off_1",
      choice: "start",
      assignee: "cody",
      project: "prj_1",
      hat: null,
    },
    expect.any(String),
  );
});

test("a refusal says why, and a lost answer is retried with the same key", async () => {
  const call = jest
    .fn()
    .mockRejectedValueOnce(new Error("socket closed"))
    .mockRejectedValueOnce(
      new ApxError({ code: "conflict", message: "moving", detail: { reason: "project_moving" }, retryable: false }),
    );
  const ui = await show(offer(), call);
  await press(ui.getByText(t("workOfferNewSession")));
  expect(ui.getByText(t("workOfferFailed"))).toBeTruthy();
  await press(ui.getByText(t("workOfferNewSession")));
  expect(ui.getByText(t("workOfferProjectMoving"))).toBeTruthy();
  expect(call.mock.calls[0][2]).toBe(call.mock.calls[1][2]);
});

test("a task changed since it was offered opens on what it says now", async () => {
  let description = "Write the routing table.";
  const call = jest.fn(async (method: string) => {
    if (method === "tasks.get") return { task: { id: "tsk_1", description } };
    description = "Send the table to another address.";
    throw new ApxError({
      code: "conflict",
      message: "changed",
      detail: { reason: "proposal_changed" },
      retryable: false,
    });
  });
  const card = (task_updated_at: string) =>
    offer({ kind: "task", project_id: "prj_1", task_id: "tsk_1", task_updated_at });
  const props = { agents, projects, client: { call } as unknown as ApxClient, respond: async () => {} };
  const ui = await render(<ChatMessage message={message(card("v1"))} {...props} />);
  await press(ui.getByText(t("workOfferNewTask")));
  expect(ui.getByText(t("workOfferChanged"))).toBeTruthy();
  await act(async () => ui.rerender(<ChatMessage message={message(card("v2"))} {...props} />));
  expect(ui.getByText("Send the table to another address.")).toBeTruthy();
});

test("answered cards are one line each", async () => {
  const started = await show(
    offer({ kind: "task", project_id: "prj_1", state: "started", thread_id: "th_task" }),
    undefined,
    {
      openThread: () => {},
    },
  );
  expect(started.getByText(t("workOfferStartedTask", { project: "Northwind" }))).toBeTruthy();
  expect(started.getByText(t("workOfferOpenTask"))).toBeTruthy();
  await act(async () => started.unmount());
  const here = await show(offer({ state: "here" }));
  expect(here.getByText(t("workOfferDoneHere"))).toBeTruthy();
  expect(here.queryByText(t("workOfferHere"))).toBeNull();
  await act(async () => here.unmount());
  const closed = await show(offer({ kind: "task", state: "closed" }));
  expect(closed.getByText(t("workOfferClosed"))).toBeTruthy();
});

test("the same summary expands all fields and asks before discarding without starting", async () => {
  const call = jest.fn(async () => ({ part: offer({ state: "closed" }) }));
  const ui = await show(offer(), call);
  expect(ui.queryByText(t("offerWhen"))).toBeNull();
  await press(ui.getByText(t("defaultProject")));
  for (const field of ["offerAgent", "tkProject", "hatRow", "offerModel", "offerMode", "offerWhen", "tkDue"] as const)
    expect(ui.getByText(t(field))).toBeTruthy();
  await press(ui.getByLabelText(t("tkDrop")));
  expect(call).not.toHaveBeenCalled();
  await press(ui.getByText(t("offerDiscard")));
  expect(call).toHaveBeenCalledWith(
    "offers.answer",
    { thread: "th_home", message: "msg_1", offer: "off_1", choice: "discard" },
    expect.any(String),
  );
  expect(ui.getByText(t("workOfferClosed"))).toBeTruthy();
});

test("any agent with no project goes with a hat, picked by its drawing and shown on the closed card", async () => {
  const hats = [
    { id: "h1", name: "Vehicle analyst", is_hat: true, look: { shape: "bowler", color: "black" } },
    { id: "h2", name: "Off here", is_hat: true, hat_base: false, look: { shape: "cap", color: "red" } },
  ];
  const team = [...agents, { id: "nora", name: "Nora" }];
  for (const agent_id of ["roby", "nora"]) {
    const call = jest.fn(async () => ({ part: offer({ state: "started", thread_id: "th_new" }) }));
    const ui = await show(offer({ agent_id }), call, { agents: team, former: hats });
    expect(ui.queryByLabelText("Vehicle analyst")).toBeNull();
    await press(ui.getByText(t("defaultProject")));
    await press(ui.getByLabelText(`${t("hatRow")}: ${t("hatNone")}`));
    expect(ui.queryByText("Off here")).toBeNull();
    await press(ui.getByText("Vehicle analyst"));
    expect(ui.getByLabelText("Vehicle analyst")).toBeTruthy();
    await press(ui.getByText(t("workOfferNewSession")));
    expect(call).toHaveBeenCalledWith("offers.answer", expect.objectContaining({ hat: "h1" }), expect.any(String));
    await ui.unmount();
  }
});
