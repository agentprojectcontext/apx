import { act, fireEvent, render } from "@testing-library/react-native";
import type { Agent, Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import type { ApxClient, Message } from "../src/protocol";
import { HatPlanCard } from "../src/ui/chat/HatPlanCard";

jest.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

type Plan = Extract<Message["parts"][number], { type: "hat_plan" }>;
const plan = (extra: Partial<Plan> = {}): Plan => ({
  type: "hat_plan",
  plan_id: "hpl_1",
  state: "saved",
  hat: "h1",
  name: "Printers",
  description: "",
  instructions: "Measure first.",
  skills: [],
  shape: "hardhat",
  ...extra,
});
const agents = [
  { id: "roby", name: "Roby", kind: "secretary" },
  { id: "rosa", name: "Rosa", project_id: "p1" },
  { id: "nilo", name: "Nilo", project_id: "p2" },
  { id: "vera", name: "Vera" },
] as Agent[];
const one = [
  { id: "p1", name: "Acme", hats: "rosa" },
  { id: "p3", name: "Northwind" },
];
const both = [...one, { id: "p2", name: "Shop", hats: "nilo" }];
const roby = { id: "t0", kind: "loose", agent_ids: ["roby"] } as Thread;
const rosa = { id: "t1", kind: "loose", agent_ids: ["rosa"], project_id: "p1" } as Thread;

const core = () =>
  jest.fn(async (method: string, _params?: unknown, _key?: string): Promise<unknown> => {
    if (method === "hats.list")
      return {
        hats: [
          { id: "h1", used_in: [] },
          { id: "h2", used_in: [{ id: "p1" }] },
        ],
        projects: [{ id: "~default" }, { id: "p1" }, { id: "p2" }],
      };
    if (method === "threads.create") return { id: "t9" };
    if (method === "hats.accept") return { part: plan() };
    return {};
  });
const show = (part: Plan, thread: Thread, projects = one, call = core(), openThread = jest.fn()) => {
  const client = { call } as unknown as ApxClient;
  return {
    call,
    openThread,
    ui: render(
      <HatPlanCard part={part} messageId="m1" client={client} chat={{ thread, projects, agents, openThread }} />,
    ),
  };
};
const press = (node: Parameters<typeof fireEvent.press>[0]) => act(async () => fireEvent.press(node));
const more = (view: { getByLabelText: (label: string) => Parameters<typeof press>[0] }) =>
  press(view.getByLabelText(t("hatPlanMore", { name: "Printers" })));

test("a hat made opens a session with the agent that can wear it, whose project uses it from then on", async () => {
  const { call, openThread, ui } = show(plan(), roby);
  const view = await ui;
  expect(view.queryByText(t("save"))).toBeNull();
  // One line: how it works is read in its page.
  expect(view.queryByText("Measure first.")).toBeNull();
  await more(view);
  await press(view.getByText(t("hatPlanSession", { agent: "Rosa" })));
  expect(call).toHaveBeenCalledWith("projects.hats_pick", { project: "p1", hats: ["h2", "h1"] });
  expect(call).toHaveBeenCalledWith("threads.create", { kind: "loose", agent_id: "h1", project_id: "p1" });
  expect(openThread).toHaveBeenCalledWith("t9");
});

test("with several agents that could wear it, the owner picks one", async () => {
  const { openThread, ui } = show(plan(), roby, both);
  const view = await ui;
  await more(view);
  expect(view.getByText(t("hatPlanSession", { agent: "Rosa" }))).toBeTruthy();
  expect(view.getByText(t("hatPlanSession", { agent: "Nilo" }))).toBeTruthy();
  expect(openThread).not.toHaveBeenCalled();
});

test("in a chat with an agent that wears hats it goes on right there", async () => {
  const { call, ui } = show(plan(), rosa);
  const view = await ui;
  await more(view);
  await press(view.getByText(t("hatPlanWear", { agent: "Rosa" })));
  expect(call).toHaveBeenCalledWith("threads.hat", { thread: "t1", hat: "h1" });
  await view.unmount();
  const worn = await show(plan(), { ...rosa, hat: "h1" }).ui;
  expect(worn.getByText(t("hatPlanWorn", { agent: "Rosa" }))).toBeTruthy();
});

test("one that waits is saved by the owner, and says why when it could not go on", async () => {
  const { call, ui } = show(plan({ state: "offered", hat: undefined }), roby);
  const view = await ui;
  expect(view.queryByText(t("hatPlanSession", { agent: "Rosa" }))).toBeNull();
  await press(view.getByText(t("save")));
  expect(call).toHaveBeenCalledWith("hats.accept", { message: "m1", plan: "hpl_1" }, "key");
  await more(view);
  call.mockRejectedValueOnce(new Error("no core"));
  await press(view.getByText(t("hatPlanSession", { agent: "Rosa" })));
  expect(view.getByText(t("hatPlanNextFailed", { error: "no core" }))).toBeTruthy();
});

test("an agent with no project puts it on or starts a session with it, which the base project then uses", async () => {
  const { call, openThread, ui } = show(plan(), { id: "t2", kind: "loose", agent_ids: ["vera"] } as Thread);
  const view = await ui;
  await more(view);
  expect(view.getByText(t("hatPlanWear", { agent: "Vera" }))).toBeTruthy();
  expect(view.getByText(t("defaultProject"))).toBeTruthy();
  await press(view.getByText(t("hatPlanSession", { agent: "Vera" })));
  expect(call).toHaveBeenCalledWith("projects.hats_pick", { project: "~default", hats: ["h1"] });
  expect(call).toHaveBeenCalledWith("threads.create", { kind: "loose", agent_id: "vera" });
  expect(call).toHaveBeenCalledWith("threads.hat", { thread: "t9", hat: "h1" });
  expect(openThread).toHaveBeenCalledWith("t9");
});

test("from a project's chat, one for no project in particular also starts a session outside any", async () => {
  const { ui } = show(plan(), rosa);
  const view = await ui;
  await more(view);
  expect(view.getByText(t("hatPlanSession", { agent: "Roby" }))).toBeTruthy();
});
