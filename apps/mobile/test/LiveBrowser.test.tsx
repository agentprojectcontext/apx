// An agent needs the owner in a page of the computer's browser: the phone enters it, never its own browser.
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { t } from "../src/i18n";
import { type ApxClient, ApxError } from "../src/protocol";
import { BrowserCard } from "../src/ui/chat/BrowserCard";
import { InputCard } from "../src/ui/chat/InputCard";
import { LiveBrowser } from "../src/ui/chat/LiveBrowser";

jest.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
jest.mock("../src/chat/mediaFiles", () => ({ mediaFile: async () => "file:///last.jpg" }));

test("a previous turn shows its own saved page, never a new frame from that tab", async () => {
  const { call, client } = fakeClient();
  const card = {
    type: "browser",
    tab: "t1",
    url: URL,
    title: "Acme",
    state: "done",
    shot: { media_id: "med_1", title: "Acme" },
  } as const;
  const ui = await render(<BrowserCard part={card} agentName="Kai" client={client} />);
  expect((await ui.findByTestId("browser-preview")).props.source.uri).toBe("file:///last.jpg");
  expect(call).not.toHaveBeenCalled();
  await ui.unmount();
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 20, right: 0, bottom: 20, left: 0 } };
const URL = "http://127.0.0.1:9000/login";

test("an older desktop that cannot stream calls for an update, not a connection check", async () => {
  const call = jest
    .fn()
    .mockRejectedValue(new ApxError({ code: "unknown_method", message: "browser node does not serve browser.frame" }));
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <LiveBrowser client={{ call } as never} tab="t1" title="Acme" onClose={jest.fn()} />
    </SafeAreaProvider>,
  );
  const page = await ui.findByLabelText(t("livePage", { title: "Acme" }));
  await fireEvent(page, "layout", { nativeEvent: { layout: { width: 390, height: 700 } } });
  expect(await ui.findByText(t("liveUpdate"))).toBeTruthy();
  expect(ui.queryByText(t("liveLostBody"))).toBeNull();
  expect(call).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

function fakeClient() {
  let frames = 0;
  const call = jest.fn(async (method: string) => {
    if (method === "browser.enter") return { tab: "t7" };
    if (method === "browser.frame")
      return frames++ ? new Promise(() => {}) : { seq: 1, mime: "image/jpeg", data: "AAAA", width: 390, height: 700 };
    return {};
  });
  return { call, client: { call } as unknown as ApxClient };
}
test("only a current embedded page requests a preview, without taking control or resizing the tab", async () => {
  const { call, client } = fakeClient();
  const card = { type: "browser", tab: "t1", url: URL, title: "Acme", state: "agent" } as const;
  const ui = await render(<BrowserCard part={card} agentName="Kai" client={client} />);
  expect(call).not.toHaveBeenCalled();
  await ui.rerender(<BrowserCard part={{ ...card, environment: "vm" }} agentName="Kai" client={client} current />);
  expect(call).not.toHaveBeenCalled();
  await ui.rerender(<BrowserCard part={card} agentName="Kai" client={client} current />);
  const image = await ui.findByTestId("browser-preview");
  expect(image.props.source.uri).toBe("data:image/jpeg;base64,AAAA");
  expect(call.mock.calls).toEqual([["browser.frame", { tab: "t1", max_width: 640 }]]);
  await ui.rerender(<BrowserCard part={card} agentName="Kai" client={client} />);
  expect(ui.queryByTestId("browser-preview")).toBeNull();
  await ui.unmount();
});

const part = {
  type: "input",
  input_id: "inp_1",
  kind: "question",
  state: "pending",
  prompt: "Pick your Acme account",
  tab: { tab: "t1", url: URL, title: "Acme" },
} as never;

test("the card enters the agent's page, where touches and typing go, and Done gives it back", async () => {
  const { call, client } = fakeClient();
  const ui = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <InputCard part={part} client={client} respond={jest.fn()} />
    </SafeAreaProvider>,
  );
  await fireEvent.press(ui.getByRole("button", { name: t("liveEnter") }));
  const page = await ui.findByLabelText(t("livePage", { title: "Acme" }));
  expect(call).toHaveBeenCalledWith("browser.enter", { input: "inp_1" });
  await fireEvent(page, "layout", { nativeEvent: { layout: { width: 390, height: 700 } } });
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      "browser.frame",
      expect.objectContaining({ tab: "t7", fit: { width: 390, height: 700 } }),
    ),
  );
  await fireEvent.changeText(ui.getByTestId("live-keys", { includeHiddenElements: true }), "ada");
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith("browser.input", { tab: "t7", events: [{ type: "text", text: "ada" }] }),
  );
  await fireEvent.press(ui.getAllByRole("button", { name: t("done") }).at(-1) as never);
  await waitFor(() => expect(call).toHaveBeenCalledWith("browser.control", { tab: "t7", mode: "done" }));
  await act(async () => {});
  await ui.unmount();
});

test("a page of the computer itself opens only at the address the core gives for the phone", async () => {
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
  const there = "https://box.tail0.ts.net:3000/";
  const call = jest.fn(async () => ({ url: there }));
  const card = { type: "browser", tab: "t1", url: URL, title: "Acme", state: "agent" } as never;
  const ui = await render(<BrowserCard part={card} agentName="Kai" client={{ call } as never} />);
  await act(async () => void fireEvent.press(ui.getByRole("link")));
  expect(call).toHaveBeenCalledWith("pages.open", { url: URL, here: false }, "key");
  expect(open.mock.calls).toEqual([[there]]);
  await ui.unmount();
  const alone = await render(<BrowserCard part={card} agentName="Kai" />);
  expect(alone.queryByRole("link")).toBeNull();
  await alone.unmount();
});
