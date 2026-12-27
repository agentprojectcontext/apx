import { act, fireEvent, render } from "@testing-library/react-native";
import { t } from "../src/i18n";
import type { Message } from "../src/protocol";
import { HatListCard } from "../src/ui/chat/HatListCard";

type HatList = Extract<Message["parts"][number], { type: "hat_list" }>;

test("a review shows how many were changed and deleted, each hat with how it was left, the rest on a press", async () => {
  const items: HatList["items"] = [
    ...[1, 2, 3, 4, 5].map((n) => ({ id: `r${n}`, name: `QA ${n}`, did: "removed" as const, project: `Shop ${n}` })),
    { id: "c1", name: "Sales", did: "changed" as const },
  ];
  const ui = await render(<HatListCard part={{ type: "hat_list", items }} />);
  expect(ui.getByText(`${t("hatList_changed_one")} · ${t("hatList_removed_n", { n: 5 })}`)).toBeTruthy();
  expect(ui.getByText(t("hatList_changed"))).toBeTruthy();
  expect(ui.queryByText("QA 5")).toBeNull();
  await act(async () => void fireEvent.press(ui.getByText(t("hatListAll", { n: 6 }))));
  expect(ui.getByText("QA 5")).toBeTruthy();
  expect(ui.getAllByText(t("hatList_removed"))).toHaveLength(5);
});
