import { render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { emptyWorkspace, type Thread } from "../src/hooks/useWorkspace";
import { t } from "../src/i18n";
import { ResumeChat } from "../src/nav/ResumeChat";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { TopBar } from "../src/ui/kit";

jest.mock("../src/chat/mediaFiles", () => ({}));

/** The side a finger has to hit, in dp. */
const LEAST = 44;

test("the bar's buttons and the way back to a chat are big enough for a finger", async () => {
  const search = { set: jest.fn(), label: t("searchChats") };
  const bar = (value?: string) => (
    <TopBar
      title="Chats"
      search={{ ...search, value }}
      actions={[{ icon: "Plus", label: "Add", onPress: jest.fn() }]}
    />
  );
  const ui = await render(bar());
  const side = (name: string, key: "width" | "height") =>
    StyleSheet.flatten(ui.getByRole("button", { name }).props.style)[key];
  for (const name of [t("searchChats"), "Add"])
    for (const key of ["width", "height"] as const) expect(side(name, key)).toBeGreaterThanOrEqual(LEAST);
  await ui.rerender(bar(""));
  for (const key of ["width", "height"] as const) expect(side(t("closeSearch"), key)).toBeGreaterThanOrEqual(LEAST);
  const [thread] = inboxFixtures().threads as [Thread];
  await ui.rerender(<ResumeChat thread={thread} data={emptyWorkspace} open={jest.fn()} />);
  expect(StyleSheet.flatten(ui.getByRole("button").props.style).height).toBeGreaterThanOrEqual(LEAST);
  await ui.unmount();
});
