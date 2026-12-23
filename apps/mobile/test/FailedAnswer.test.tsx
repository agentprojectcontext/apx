import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { t } from "../src/i18n";
import { AgentFolderPage } from "../src/pages/AgentFolderPage";
import type { ApxClient } from "../src/protocol";
import { FailedAnswer } from "../src/ui/chat/FailedAnswer";

// The kit's faces come through the media cache, which needs the phone's gallery module.
jest.mock("../src/chat/mediaFiles", () => ({}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const mount = (children: React.ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{children}</SafeAreaProvider>);

test("an answer that failed goes out only when the owner presses, the agent's or their own", async () => {
  const call = jest.fn(async (_method: string, _params: unknown) => ({}));
  const onModel = jest.fn();
  const card = (key: string) => (
    <FailedAnswer
      key={key}
      client={{ call } as unknown as ApxClient}
      thread="th_1"
      agent="Roby"
      name="Alex"
      alone
      model="Fast"
      onModel={onModel}
    />
  );
  const ui = await mount(card("a"));
  expect(ui.getByText(t("failedTitle", { agent: "Roby", name: "Alex" }))).toBeVisible();
  expect(ui.getByText(t("failedAlone", { agent: "Roby" }))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("failedModel", { model: "Fast" }) }));
  expect(onModel).toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: t("failedWrite") }));
  await fireEvent.changeText(ui.getByLabelText(t("failedYours", { name: "Alex" })), "  I am on it ");
  expect(call).not.toHaveBeenCalled();
  await fireEvent.press(ui.getByRole("button", { name: t("failedSend", { name: "Alex" }) }));
  await waitFor(() => expect(call).toHaveBeenCalledWith("channels.send", { thread: "th_1", text: "I am on it" }));
  await ui.unmount();
  const again = await mount(card("b"));
  await fireEvent.press(again.getByRole("button", { name: t("failedAgain") }));
  await waitFor(() => expect(call).toHaveBeenLastCalledWith("channels.answer_again", { thread: "th_1" }));
  await again.unmount();
});

test("two versions of a project's agents: the newer is picked, and the owner's pick is what is kept", async () => {
  const side = (at: string) => ({ at, size: 10 });
  const files = [
    { path: "agents/sales.md", apx: side("2026-03-02T10:00:00Z"), apc: side("2026-01-02T10:00:00Z") },
    { path: "memory.md", apx: side("2026-01-02T10:00:00Z"), apc: side("2026-03-02T10:00:00Z") },
  ];
  const call = jest.fn(async (method: string, _params: Record<string, unknown>) =>
    method === "projects.folder_versions" ? { files } : {},
  );
  const back = jest.fn();
  const project = { id: "p_1", name: "Acme" } as unknown as Parameters<typeof AgentFolderPage>[0]["project"];
  const ui = await mount(<AgentFolderPage project={project} call={call} back={back} />);
  await waitFor(() => expect(ui.getByText(t("folderAgent", { name: "sales" }))).toBeVisible());
  await fireEvent.press(ui.getAllByRole("tab", { name: t("folderBefore") })[0] as never);
  await fireEvent.press(ui.getByRole("button", { name: t("folderKeep") }));
  await waitFor(() => expect(back).toHaveBeenCalled());
  expect(call).toHaveBeenLastCalledWith("projects.keep_versions", {
    project: "p_1",
    files: [
      { path: "agents/sales.md", keep: "apc" },
      { path: "memory.md", keep: "apc" },
    ],
  });
  await ui.unmount();
});
