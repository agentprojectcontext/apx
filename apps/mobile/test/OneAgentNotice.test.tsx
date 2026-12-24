// Every project with one agent, on the phone: the question, who stays, the start and how it ended.
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { Agent, Project } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { OneAgentNotice } from "../src/oneagent/OneAgentNotice";
import type { ApxClient, CoreEvent, HatsPreview, HatsSwitch } from "../src/protocol";

jest.mock("expo-crypto", () => ({ randomUUID: () => "id-1" }));
const mockOpened = jest.fn();
jest.mock("react-native/Libraries/Modal/Modal", () => {
  const { useEffect } = jest.requireActual("react");
  return {
    __esModule: true,
    default: ({ children }: { children: unknown }) => {
      useEffect(() => void mockOpened(), []);
      return children;
    },
  };
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const agents = [
  { id: "nilo", name: "Nilo", project_id: "p1" },
  { id: "vera", name: "Vera", role: "Checks", project_id: "p1" },
] as Agent[];
const projects = [
  { id: "p1", name: "Acme" },
  { id: "p2", name: "Shop" },
] as Project[];
const seen = (agent: Agent = agents[0] as Agent): HatsPreview =>
  ({
    project: "p1",
    project_name: "Acme",
    agent: { id: agent.id, name: agent.name },
    agents: agents.map(({ id, name }) => ({ id, name })),
    hats: [],
    limits: [],
    answers: [{ id: "vera", name: "Vera" }],
    routines: [],
    chats_read_only: 1,
  }) as unknown as HatsPreview;
const row = (project: string, extra: object = {}) => ({ project, agent: "nilo", id: project, state: "done", ...extra });
const going = (extra: object = {}) =>
  ({ id: "s1", state: "done", at: "", backup: "", projects: [row("p1")], ...extra }) as unknown as HatsSwitch;

type Answers = Record<string, (params: never) => unknown>;
function show(answers: Answers, extra: Partial<ComponentProps<typeof OneAgentNotice>> = {}) {
  const call = jest.fn(async (method: string, params: never) => answers[method]?.(params));
  const heard = new Set<(e: CoreEvent) => void>();
  const listen = (cb: (e: CoreEvent) => void) => {
    heard.add(cb);
    return () => void heard.delete(cb);
  };
  const props = { client: { call } as unknown as ApxClient, online: true, listen, agents, projects };
  const ui = render(
    <SafeAreaProvider initialMetrics={metrics}>
      <OneAgentNotice {...props} openRoutines={jest.fn()} {...extra} />
    </SafeAreaProvider>,
  );
  const changed = () => act(async () => heard.forEach((cb) => void cb({ type: "team.updated" } as CoreEvent)));
  return { ui, call, changed };
}

test("it says what changes, takes another agent and starts with the ones shown", async () => {
  const { ui: made, call } = show({
    "projects.hats_switch": () => ({ due: ["p1"] }),
    "projects.hats_all": () => ({ projects: [seen(), { ...seen(), project: "p2" }] }),
    "projects.hats_preview": () => seen(agents[1]),
    "projects.hats_start": () => going({ state: "copying", projects: [row("p1", { state: "waiting" })] }),
  });
  const ui = await made;
  expect(await ui.findByText(t("oaTitle"))).toBeTruthy();
  expect(ui.getByText(t("oaChats", { n: 1 }))).toBeTruthy();
  expect(ui.getByText(t("oaAnswers", { names: "Vera" }))).toBeTruthy();
  // Only the projects still waiting for a yes.
  const rows = ui.getAllByLabelText(t("oaRow", { agent: "Nilo", project: "Acme" }));
  expect(rows).toHaveLength(1);
  await fireEvent.press(rows[0] as never);
  await fireEvent.press(await ui.findByText("Checks"));
  await ui.findByLabelText(t("oaRow", { agent: "Vera", project: "Acme" }));
  await fireEvent.press(ui.getByText(t("oaStart")));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      "projects.hats_start",
      { id: "id-1", projects: [{ project: "p1", agent: "vera" }] },
      "id-1",
    ),
  );
  expect(await ui.findByText(t("oaGoing"))).toBeTruthy();
});

test("the agent picked shows at once and stays when the projects are read again", async () => {
  let answer = (_: HatsPreview) => {};
  const slow = new Promise<HatsPreview>((done) => {
    answer = done;
  });
  let due = ["p1"];
  const { ui: made, changed } = show({
    "projects.hats_switch": () => ({ due }),
    "projects.hats_all": () => ({ projects: [seen(), { ...seen(), project: "p2", project_name: "Shop" }] }),
    "projects.hats_preview": () => slow,
  });
  const ui = await made;
  await fireEvent.press(await ui.findByLabelText(t("oaRow", { agent: "Nilo", project: "Acme" })));
  await fireEvent.press(await ui.findByText("Checks"));
  // Before the core answers, and after a change elsewhere reads the list again.
  const vera = t("oaRow", { agent: "Vera", project: "Acme" });
  expect(await ui.findByLabelText(vera)).toBeTruthy();
  await changed();
  expect(ui.getByLabelText(vera)).toBeTruthy();
  await act(async () => answer(seen(agents[1])));
  expect(ui.getByLabelText(vera)).toBeTruthy();
  // Another project joins the list.
  due = ["p1", "p2"];
  await changed();
  expect(await ui.findByLabelText(t("oaRow", { agent: "Nilo", project: "Shop" }))).toBeTruthy();
  expect(ui.getByLabelText(vera)).toBeTruthy();
});

test("started on the computer, it follows it there and says how it ended until it is read", async () => {
  let now: object = { due: [], switch: going({ state: "going", projects: [row("p1", { state: "waiting" })] }) };
  const openRoutines = jest.fn();
  const { ui: made, call, changed } = show({ "projects.hats_switch": () => now }, { openRoutines });
  const ui = await made;
  expect(await ui.findByText(t("oaGoing"))).toBeTruthy();
  const waits = [{ code: "active_work", names: [] }];
  now = {
    due: [],
    switch: going({
      state: "going",
      projects: [row("p1", { asks_more: ["Weekly summary"] }), row("p2", { state: "waiting", waits })],
    }),
  };
  await changed();
  expect(await ui.findByText(t("oaDoneTitle"))).toBeTruthy();
  expect(ui.getByText(t("oaWaitsWork"))).toBeTruthy();
  await fireEvent.press(ui.getByText(t("oaSeeRoutines")));
  expect(openRoutines).toHaveBeenCalled();
  expect(call).toHaveBeenCalledWith("projects.hats_seen", { id: "s1" }, "id-1");
  expect(ui.queryByText(t("oaDoneTitle"))).toBeNull();
});

test("with nothing to ask, or read already, it shows nothing", async () => {
  const { ui: made } = show({ "projects.hats_switch": () => ({ due: [], switch: going({ seen: true }) }) });
  const ui = await made;
  await act(async () => undefined);
  expect(ui.queryByRole("header")).toBeNull();
});

test("the question, how it goes and how it ended share one window", async () => {
  let state: object = { due: ["p1"] };
  const { ui: made, changed } = show({
    "projects.hats_switch": () => state,
    "projects.hats_all": () => ({ projects: [seen()] }),
  });
  const ui = await made;
  expect(await ui.findByText(t("oaTitle"))).toBeTruthy();
  mockOpened.mockClear();
  state = { due: [], switch: going({ state: "going", projects: [row("p1", { state: "waiting" })] }) };
  await changed();
  expect(await ui.findByText(t("oaKeepUsing"))).toBeTruthy();
  state = { due: [], switch: going() };
  await changed();
  expect(await ui.findByText(t("oaOk"))).toBeTruthy();
  expect(mockOpened).not.toHaveBeenCalled();
});
