import { fireEvent, render } from "@testing-library/react-native";
import { t } from "../src/i18n";
import { SkillsRow } from "../src/ui/chat/SkillsRow";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

test("skills scroll across, fading only the clipped ends, and still open on tap", async () => {
  const ui = await render(
    <SkillsRow
      client={undefined}
      projectId={undefined}
      part={{ type: "skills", engine: "local", loaded: ["deploy"], hinted: ["document"], scored: [] }}
    />,
  );
  const rail = ui.getByTestId("skills-scroll");
  expect(rail.props.horizontal).toBe(true);
  const edges = () => ["left", "right"].filter((side) => ui.queryByTestId(`fade-${side}`));
  const resize = (width: number) => fireEvent(rail, "layout", { nativeEvent: { layout: { width } } });
  await resize(160);
  await fireEvent(rail, "contentSizeChange", 300, 22);
  expect(edges()).toEqual(["right"]);
  const scroll = (x: number) => fireEvent.scroll(rail, { nativeEvent: { contentOffset: { x, y: 0 } } });
  await scroll(80);
  expect(edges()).toEqual(["left", "right"]);
  await scroll(140);
  expect(edges()).toEqual(["left"]);
  await resize(340);
  expect(edges()).toEqual([]);
  await resize(160);
  await fireEvent(rail, "contentSizeChange", 110, 22);
  expect(edges()).toEqual([]);
  await fireEvent.press(ui.getByRole("button", { name: "deploy" }));
  expect(ui.getByText(t("skillsLoaded"))).toBeTruthy();
});
