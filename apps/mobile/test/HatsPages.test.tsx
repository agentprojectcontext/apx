import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { OwnerHat } from "../src/hats/hats";
import { useHats } from "../src/hats/useHats";
import { t } from "../src/i18n";
import { HatEditPage } from "../src/pages/HatEditPage";
import { HatPage } from "../src/pages/HatPage";
import { HatsPage } from "../src/pages/HatsPage";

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
  ] as unknown as OwnerHat[],
  projects: [{ id: "p1", name: "Acme" }],
};
const core = () =>
  jest.fn(async (method: string, _params: Record<string, unknown>): Promise<unknown> => {
    if (method === "hats.list") return list;
    if (method === "agents.get") return { prompt: "Measure first." };
    if (method === "hats.save") return { hat: { id: "h9" } };
    return {};
  });

test("the list shows the owner's hats, then a project's, and adds a ready one", async () => {
  const call = core();
  const open = jest.fn();
  const write = jest.fn();
  const List = () => <HatsPage hats={useHats(call, 0)} call={call} open={open} write={write} />;
  const ui = await mount(<List />);
  await waitFor(() => ui.getByText("Printers"));
  expect(ui.getByText("Copy")).toBeTruthy();
  await press(ui.getByText("Printers"));
  expect(open).toHaveBeenCalledWith("h1");
  await press(ui.getAllByText(t("hatsAdd"))[0] as never);
  await waitFor(() => expect(open).toHaveBeenCalledWith("h9"));
  expect(call).toHaveBeenCalledWith("hats.save", expect.objectContaining({ skills: [] }));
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
  const asked = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const from = { name: "Laser", description: "Cutting", instructions: "Mine.", skills: [], shape: "beret" };
  const ui = await mount(<HatEditPage from={from} call={call} back={jest.fn()} saved={jest.fn()} />);
  await press(ui.getByText(t("hatsWrite")));
  expect(asked).toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  asked.mockRestore();
});
