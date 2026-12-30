import { fireEvent, render } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { HAT_SHAPES } from "../../../packages/protocol/src/index.ts";
import type { Agent, Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { hatWorn, ThreadAvatar } from "../src/pages/InboxRows";
import type { Message } from "../src/protocol";
import { ChatMessage } from "../src/ui/ChatMessage";
import { HatPill, HatSheet } from "../src/ui/chat/HatSheet";
import { HAT_ART } from "../src/ui/hatArt";
import { HAT_IMAGES } from "../src/ui/hatImages";
import { AgentAvatar, HatMark } from "../src/ui/kit";

jest.mock("../src/chat/mediaFiles", () => ({}));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const mount = (children: React.ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>);
const cap = { shape: "cap" };
const hats: Agent[] = [
  { id: "h1", name: "Edición", role: "Escribe los textos", look: cap, is_hat: true },
  { id: "h2", name: "Código", look: { shape: "hardhat" }, is_hat: true },
];

test("the phone draws every hat the core may give, and one it does not know yet", async () => {
  expect(Object.keys(HAT_ART).sort()).toEqual([...HAT_SHAPES].sort());
  expect(Object.keys(HAT_IMAGES).sort()).toEqual([...HAT_SHAPES].sort());
  // A value the native drawing does not take is only a warning, and draws nothing.
  const warned = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  const ui = await mount(
    <>
      {[...HAT_SHAPES, "from-a-newer-core"].map((shape) => (
        <HatMark key={shape} look={{ shape }} />
      ))}
      <AgentAvatar name="Nilo" hat={cap} />
      <AgentAvatar name="Nilo" hat={null} />
    </>,
  );
  expect(warned).not.toHaveBeenCalled();
  warned.mockRestore();
  await ui.unmount();
});

test("the sheet puts a hat on, marks the one on and takes it off", async () => {
  const pick = jest.fn();
  const sheet = (current?: string) => (
    <HatSheet agent="Nilo" hats={hats} current={current} onPick={pick} onClose={() => undefined} />
  );
  let ui = await mount(sheet("h1"));
  expect(ui.getByText(t("hatTitle", { name: "Nilo" }))).toBeVisible();
  expect(ui.getByRole("button", { name: "Edición" })).toBeSelected();
  await fireEvent.press(ui.getByRole("button", { name: "Código" }));
  expect(pick).toHaveBeenLastCalledWith("h2");
  await ui.unmount();

  ui = await mount(sheet("h1"));
  await fireEvent.press(ui.getByRole("button", { name: t("hatOff") }));
  expect(pick).toHaveBeenLastCalledWith(null);
  await ui.unmount();

  ui = await mount(sheet());
  expect(ui.queryByRole("button", { name: t("hatOff") })).toBeNull();
  await ui.unmount();
});

test("the header's pill says the hat of the chat and opens the sheet", async () => {
  const press = jest.fn();
  const ui = await mount(<HatPill look={cap} name="Edición" onPress={press} />);
  await fireEvent.press(ui.getByRole("button", { name: t("hatLabel", { hat: "Edición" }) }));
  expect(press).toHaveBeenCalled();
  await ui.unmount();
});

test("a chat's face wears the hat it has on, says it, and wears none that is gone", async () => {
  const thread = { id: "th", hat: "h1", kind: "agent", agent_ids: ["nilo"], title: "Precios" } as unknown as Thread;
  expect(hatWorn(thread, hats)?.look).toBe(cap);
  expect(hatWorn({ ...thread, hat: "gone" }, hats)).toBeUndefined();
  expect(hatWorn({ id: "th" } as Thread, hats)).toBeUndefined();
  const ui = await mount(
    <ThreadAvatar
      thread={thread}
      agents={[{ id: "nilo", name: "Nilo" }]}
      size={22}
      data={{ channels: [], persons: [], former: hats, routines: [] }}
    />,
  );
  expect(ui.getByLabelText(t("agentInHat", { name: "Nilo", hat: "Edición" }))).toBeTruthy();
  await ui.unmount();
});

test("a routine's assignment picks the face, independently of the hat", async () => {
  const worker: Agent = { id: "custom-home", name: "Home", kind: "secretary", blob: "menta" };
  for (const hat of ["h1", undefined]) {
    for (const agent_id of ["h1", worker.id]) {
      const thread = {
        id: "th",
        kind: "routine",
        title: "Daily",
        agent_ids: [worker.id],
        routine_id: "r",
        hat,
      } as Thread;
      const routines = [{ id: "r", agent_id }] as import("../src/hooks/useWorkspace").Routine[];
      const ui = await mount(
        <ThreadAvatar
          thread={thread}
          agents={[worker]}
          size={24}
          data={{ channels: [], persons: [], former: hats, routines }}
        />,
      );
      expect(ui.queryByTestId("base-robot") !== null).toBe(agent_id !== worker.id);
      const name = agent_id === worker.id ? worker.name : t("genericAgent");
      expect(ui.getByLabelText(hat ? t("agentInHat", { name, hat: "Edición" }) : name)).toBeTruthy();
      await ui.unmount();
    }
  }
});

test("the agent putting a hat on is a line of the chat, not one of its steps", async () => {
  const message = {
    id: "m",
    thread_id: "th",
    seq: 1,
    author: { kind: "agent", id: "nilo" },
    parts: [
      { type: "tool", call_id: "c1", tool: "load_skill", title: "Loaded the skill", status: "ok" },
      {
        type: "notice",
        level: "info",
        code: "hat.on",
        text: "Nilo put on Edición",
        vars: { agent: "Nilo", hat: "Edición", ...cap, call: "c1" },
      },
      { type: "text", text: "Ya está." },
    ],
    created_at: "2026-12-23T10:00:00Z",
  } as Message;
  const ui = await mount(
    <ChatMessage message={message} agents={[{ id: "nilo", name: "Nilo" }]} respond={jest.fn() as never} />,
  );
  expect(ui.getByText(/Nilo.*Edición/)).toBeVisible();
  await ui.rerender(
    <SafeAreaProvider initialMetrics={metrics}>
      <ChatMessage
        message={message}
        thread={{ id: "th", kind: "routine", agent_ids: ["nilo"] } as Thread}
        agents={[{ id: "nilo", name: t("genericAgent"), blob: "base-robot" }]}
        respond={jest.fn() as never}
      />
    </SafeAreaProvider>,
  );
  expect(ui.getByText(new RegExp(`^${t("genericAgent")} .*Edición`))).toBeVisible();
  expect(ui.queryByText(/Nilo/)).toBeNull();
  expect(ui.queryByText("Loaded the skill")).toBeNull();
  await ui.unmount();
});

test("a chat kept to read shows in the list who it was with", async () => {
  const thread = { id: "t1", title: "Photos", kind: "chat", agent_ids: ["h1"], former: true } as Thread;
  const ui = await mount(
    <ThreadAvatar
      thread={thread}
      agents={[]}
      data={{ channels: [], persons: [], former: hats, routines: [] }}
      size={24}
    />,
  );
  expect(ui.getByLabelText("Edición")).toBeTruthy();
});
