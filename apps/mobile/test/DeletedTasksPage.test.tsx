import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import type { Task } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { DeletedTasksPage } from "../src/pages/DeletedTasksPage";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

const gone = [
  { id: "tsk_two", title: "Northwind price list", project_id: "p_one", deleted_at: "2026-10-18T10:00:00Z" },
  { id: "tsk_one", title: "Acme landing copy", deleted_at: "2026-10-17T10:00:00Z" },
];
const mount = (props: Partial<React.ComponentProps<typeof DeletedTasksPage>> = {}) =>
  render(
    <DeletedTasksPage
      projects={[{ id: "p_one", name: "Northwind" }] as never}
      back={jest.fn()}
      load={async () => gone}
      restore={jest.fn(async () => ({}) as Task)}
      {...props}
    />,
  );

test("a deleted task comes back with one tap and leaves the list", async () => {
  const restore = jest.fn(async () => ({}) as Task);
  const ui = await mount({ restore });
  const button = await ui.findByRole("button", { name: t("tkRestoreOne", { title: "Northwind price list" }) });
  expect(ui.getByText(/^Northwind · /)).toBeVisible();
  await act(async () => fireEvent.press(button));
  expect(restore).toHaveBeenCalledWith("tsk_two");
  await waitFor(() => expect(ui.queryByText("Northwind price list")).toBeNull());
  expect(ui.getByText("Acme landing copy")).toBeVisible();
  await ui.unmount();
});

test("one that cannot come back stays and says why; nothing deleted says so; a failed read can be tried again", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const refused = await mount({ restore: jest.fn(() => Promise.reject(new Error("Too late"))) });
  const name = t("tkRestoreOne", { title: "Acme landing copy" });
  await act(async () => fireEvent.press(await refused.findByRole("button", { name })));
  expect(alert).toHaveBeenCalledWith("Acme landing copy", "Too late");
  expect(refused.getByText("Acme landing copy")).toBeVisible();
  await refused.unmount();
  const load = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
  const ui = await mount({ load });
  await act(async () => fireEvent.press(await ui.findByRole("button", { name: t("connRetry") })));
  expect(await ui.findByText(t("tkDeletedNone"))).toBeVisible();
  await ui.unmount();
  alert.mockRestore();
});
