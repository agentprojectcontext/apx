import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { OwnerHat } from "../src/hats/hats";
import { useHats } from "../src/hats/useHats";
import { t } from "../src/i18n";
import { HatEditPage } from "../src/pages/HatEditPage";
import { HatPage } from "../src/pages/HatPage";
import { HatsImportPage } from "../src/pages/HatsImportPage";
import { HatsPage } from "../src/pages/HatsPage";
import { confirmation } from "../src/ui/ConfirmSheet";

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const mount = (children: React.ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>);
const press = (node: Parameters<typeof fireEvent.press>[0]) => act(async () => fireEvent.press(node));

const now = { chats: 0, tasks: 0, routines: 0 };
const list = {
  hats: [
    { id: "h1", name: "Printers", description: "3D printing", look: { shape: "hardhat" }, used_in: [], now },
    { id: "h2", name: "Prices", look: { shape: "beret" }, used_in: [{ id: "p1", name: "Acme" }], now },
    { id: "h3", name: "Copy", project: { id: "p1", name: "Acme" }, used_in: [{ id: "p1", name: "Acme" }], now },
    { id: "h4", name: "Old", off: true, look: { shape: "beret" }, used_in: [], now },
  ] as unknown as OwnerHat[],
  projects: [{ id: "p1", name: "Acme" }],
};
const core = (prompt = "Measure first.") =>
  jest.fn(async (method: string, _params: Record<string, unknown>): Promise<unknown> => {
    if (method === "hats.list") return list;
    if (method === "agents.get") return { prompt };
    if (method === "hats.ready")
      return {
        hats: [
          {
            id: "sales",
            group: "sell",
            name: "Sales",
            description: "Sell",
            instructions: "Ask first.",
            shape: "fedora",
          },
          {
            id: "ideas",
            group: "learn",
            name: "Ideas",
            description: "Think",
            instructions: "Many first.",
            shape: "beret",
          },
          { id: "prices", group: "run", name: "Prices", description: "Cost", instructions: "Add up.", shape: "beret" },
        ],
      };
    if (method === "hats.save") return { hat: { id: "h9" } };
    return {};
  });

test("the list shows every hat, one project's when asked, and the ones off only when asked", async () => {
  const open = jest.fn();
  const bring = jest.fn();
  const start = jest.fn(async () => {});
  const List = () => (
    <HatsPage hats={useHats(core(), 0)} open={open} write={jest.fn()} bring={bring} review={{ name: "Roby", start }} />
  );
  const ui = await mount(<List />);
  await waitFor(() => ui.getByText("Printers"));
  expect(ui.getByText("Copy")).toBeTruthy();
  // The ones turned off wait behind a button.
  expect(ui.queryByText("Old")).toBeNull();
  await press(ui.getByText(t("hatsShowOff", { n: 1 })));
  expect(ui.getByText("Old")).toBeTruthy();
  await press(ui.getByText("Printers"));
  expect(open).toHaveBeenCalledWith("h1");
  await press(ui.getByText(t("hatsImport")));
  expect(bring).toHaveBeenCalled();
  await press(ui.getByText(t("hatsReview", { name: "Roby" })));
  expect(start).not.toHaveBeenCalled();
  await press(ui.getByText(t("hatsReviewMine")));
  expect(start).toHaveBeenCalledWith(true);
  await press(ui.getByLabelText(t("hatsFilter")));
  await press(ui.getAllByText("Acme").at(-1) as never);
  await waitFor(() => expect(ui.queryByText("Printers")).toBeNull());
  expect(ui.getByText("Prices")).toBeTruthy();
  expect(ui.getByText("Copy")).toBeTruthy();
});

test("several ready hats are added at once, and one they have cannot be marked", async () => {
  const call = core();
  const back = jest.fn();
  const Import = () => <HatsImportPage hats={useHats(call, 0)} call={call} back={back} />;
  const ui = await mount(<Import />);
  await waitFor(() => ui.getByText("Sales"));
  await waitFor(() => ui.getByText(t("hatsHave")));
  await press(ui.getByText("Prices"));
  expect(ui.queryByText(t("hatsAddManyOne"))).toBeNull();
  await press(ui.getByText("Sales"));
  await press(ui.getByText("Ideas"));
  await press(ui.getByText(t("hatsAddMany", { n: 2 })));
  await waitFor(() => expect(back).toHaveBeenCalled());
  expect(call).toHaveBeenCalledWith("hats.add", {
    hats: [
      { name: "Sales", description: "Sell", instructions: "Ask first.", skills: [], shape: "fedora" },
      { name: "Ideas", description: "Think", instructions: "Many first.", skills: [], shape: "beret" },
    ],
  });
});

test("a hat is turned off from its page, and its long text opens whole", async () => {
  const call = core("Line.\n".repeat(20));
  const One = () => <HatPage id="h1" hats={useHats(call, 0)} call={call} back={jest.fn()} edit={jest.fn()} />;
  const ui = await mount(<One />);
  await waitFor(() => ui.getByText(t("hatsSeeAll")));
  await press(ui.getByText(t("hatsSeeAll")));
  expect(ui.getByText(t("hatsSeeLess"))).toBeTruthy();
  await press(ui.getByLabelText(t("hatsOff")));
  expect(call).toHaveBeenCalledWith("hats.off", { hats: ["h1"], off: true });
});

test("a hat is read whole and given to a project without taking the others from it", async () => {
  const call = core();
  const edit = jest.fn();
  const One = () => <HatPage id="h1" hats={useHats(call, 0)} call={call} back={jest.fn()} edit={edit} />;
  const ui = await mount(<One />);
  await waitFor(() => ui.getByText("Measure first."));
  await press(ui.getByLabelText(t("hatsUseIn", { project: "Acme" })));
  expect(call).toHaveBeenCalledWith("projects.hats_pick", { project: "p1", hats: ["h2", "h1"] });
  await press(ui.getByText(t("hatsEditShort")));
  expect(edit).toHaveBeenCalledWith(expect.objectContaining({ name: "Printers", instructions: "Measure first." }));
});

test("a new hat is saved with its drawing once it has a name and how to work", async () => {
  const call = core();
  const saved = jest.fn();
  const ui = await mount(<HatEditPage call={call} back={jest.fn()} saved={saved} />);
  await press(ui.getByText(t("save")));
  expect(call).not.toHaveBeenCalled();
  await act(async () => fireEvent.changeText(ui.getByLabelText(t("hatsName")), " Laser "));
  await act(async () => fireEvent.changeText(ui.getByLabelText(t("hatsHow")), "Wear glasses."));
  await press(ui.getByText(t("save")));
  expect(saved).toHaveBeenCalledWith("h9");
  expect(call).toHaveBeenCalledWith(
    "hats.save",
    expect.objectContaining({ name: "Laser", instructions: "Wear glasses.", shape: "bowler" }),
  );
});

test("what they wrote is not replaced by the AI's draft without asking", async () => {
  const call = core();
  const asked = jest.spyOn(confirmation, "ask").mockImplementation(() => undefined);
  const from = { name: "Laser", description: "Cutting", instructions: "Mine.", skills: [], shape: "beret" };
  const ui = await mount(<HatEditPage from={from} call={call} back={jest.fn()} saved={jest.fn()} />);
  await press(ui.getByText(t("hatsWrite")));
  expect(asked).toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  asked.mockRestore();
});
