import { render, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { inboxTree } from "../src/hooks/inboxTree";
import { t } from "../src/i18n";
import { AppMenu } from "../src/nav/AppMenu";
import { InboxRow } from "../src/pages/InboxRows";
import { inboxFixtures } from "../src/preview/inboxFixtures";
import { type Scheme, ThemeProvider, themes } from "../src/ui/theme";

jest.mock("../src/chat/mediaFiles", () => ({}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };

/** WCAG's contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const part = (at: number) => {
      const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test.each<Scheme>(["light", "dark"])(
  "the small words of the menu and the chat rows read well in %s",
  async (scheme) => {
    const theme = themes[scheme];
    const data = inboxFixtures();
    const [first] = data.threads;
    if (!first) throw new Error("the fixtures have no chat");
    const delegated = { ...first, id: "delegated", parent_id: "elsewhere" };
    const calls = [1, 2].map((n) => ({ ...first, id: `call${n}`, kind: "call" }));
    const rows = [...inboxTree([delegated], { routines: true }), ...inboxTree(calls, { routines: true })];
    const ui = await render(
      <ThemeProvider scheme={scheme}>
        <SafeAreaProvider initialMetrics={metrics}>
          <AppMenu
            data={data}
            host="127.0.0.1"
            online
            current="chats"
            go={jest.fn()}
            openChat={jest.fn()}
            search={jest.fn()}
            newChat={jest.fn()}
            close={jest.fn()}
            freeSpace={jest.fn()}
          />
          {rows.map((node) => (
            <InboxRow key={node.key} node={node} data={data} open={jest.fn()} />
          ))}
        </SafeAreaProvider>
      </ThemeProvider>,
    );
    const reads = (words: string, on: string, inside: Pick<typeof ui, "getAllByText"> = ui) => {
      for (const text of inside.getAllByText(words)) {
        const { color } = StyleSheet.flatten(text.props.style) as { color: string };
        expect(`${words}: ${contrast(color, on) >= 4.5}`).toBe(`${words}: true`);
      }
    };
    reads(t("recentChats"), theme.surface);
    reads(t("sections"), theme.surface);
    // How many a section has, and how many calls go in one row.
    const section = ui.getByRole("button", { name: t("agents") });
    reads(section.props.accessibilityValue.text, theme.surface, within(section));
    reads("2", theme.bg);
    reads(`${t("delegated")} ·`, theme.bg);
    await ui.unmount();
  },
);
