import { fireEvent, render } from "@testing-library/react-native";
import type * as Expo from "expo";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as links from "../../../packages/protocol/src/phone-link-client.ts";
import * as google from "../src/GooglePair";
import { GooglePair } from "../src/GooglePair";
import { t } from "../src/i18n";
import { PairScreen } from "../src/PairScreen";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: null },
}));

const config = { webClientId: "fixture", project: "demo-project", apiKey: "fixture" };
const native = { verify: jest.fn(async () => true), deviceToken: jest.fn(() => "unused") };

function chooser(onPaired = jest.fn()) {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 640 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <PairScreen link={undefined} onPaired={onPaired} />
    </SafeAreaProvider>,
  );
}

test("Google requires both public build settings and the complete native adapter", () => {
  jest.replaceProperty(Platform, "OS", "android");
  const load = jest.spyOn(jest.requireMock<typeof Expo>("expo"), "requireOptionalNativeModule");
  jest.replaceProperty(Constants, "expoConfig", { name: "APX", slug: "apx", extra: {} });
  expect(google.googleLinkConfig()).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  jest.replaceProperty(Constants, "expoConfig", { name: "APX", slug: "apx", extra: { phoneLink: config } });
  load.mockReturnValue(null);
  expect(google.googleLinkConfig()).toBeUndefined();
  expect(load).toHaveBeenCalledWith("ApxGoogleLink");
  const identify = jest.fn(async () => "fixture");
  load.mockReturnValue({ identify });
  expect(google.googleLinkConfig()).toBeUndefined();
  load.mockReturnValue({ ...native, identify });
  expect(google.googleLinkConfig()?.config).toEqual(config);
  expect(load).toHaveBeenCalledWith("ApxGoogleLink");
  expect(identify).not.toHaveBeenCalled();
});

async function fixture(
  state: "waiting" | "approved" | "closed" | "offline",
  mode: "one" | "many" | "empty" | "cancel" | "chooser" = "one",
) {
  const target = { url: "https://apx.example.com", instance: "a".repeat(64), until: Number.MAX_SAFE_INTEGER };
  const creds = { url: target.url, device: "dev_phone", token: "device-only" };
  const request = {
    id: "b".repeat(64),
    url: target.url,
    until: target.until,
    phrase: "atlas luna coco eco ABCD",
    status: jest.fn(async () => {
      if (state === "offline") throw new Error("offline");
      return state;
    }),
    claim: jest.fn(async (typed: string) => {
      if (typed === "000000") throw new Error("locked");
      if (typed !== "123456") throw new Error("mismatch");
      return creds;
    }),
    cancel: jest.fn(async () => undefined),
  };
  const setup = {
    config,
    native: { ...native, identify: jest.fn(async () => (mode === "cancel" ? null : "fixture")) },
  };
  const start = jest.fn(async () => request);
  const second = { ...target, url: "https://work.example.com", instance: "c".repeat(64) };
  const targets = mode === "many" ? [target, second] : mode === "empty" ? [] : [target];
  const discover = jest.spyOn(links, "discoverPhones").mockResolvedValue({ targets, request: start });
  const save = jest.spyOn(SecureStore, "setItemAsync").mockResolvedValue(undefined);
  const onPaired = jest.fn();
  const onCancel = jest.fn();
  if (mode === "chooser") jest.spyOn(google, "googleLinkConfig").mockReturnValue(setup);
  const ui =
    mode === "chooser"
      ? await chooser(onPaired)
      : await render(<GooglePair setup={setup} onPaired={onPaired} lock={jest.fn()} onCancel={onCancel} />);
  const press = async (name: string) => fireEvent.press(await ui.findByRole("button", { name }));
  const type = async (code: string) => fireEvent.changeText(await ui.findByLabelText(t("googleCode")), code);
  if (mode === "chooser") {
    expect(discover).not.toHaveBeenCalled();
    await press(t("pairManual"));
    await fireEvent.changeText(ui.getByLabelText(t("serverAddress")), target.url);
    await press(t("back"));
    await press(t("googleMethod"));
  }
  expect(setup.native.identify).toHaveBeenCalledTimes(1);
  expect(setup.native.identify).toHaveBeenCalledWith("fixture");
  return { ui, request, press, type, onPaired, onCancel, save, creds, setup, discover, start, second, target };
}

test("leaving a pending comparison cancels it without storing a key", async () => {
  const { ui, request, save } = await fixture("waiting");
  expect(ui.getByText(request.phrase)).toBeVisible();
  expect(ui.queryByText(t("googleConfirm"))).toBeNull();
  await ui.unmount();
  expect(request.cancel).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});

test("even an approved request needs confirmation on the phone before saving", async () => {
  const { ui, request, save, onPaired, creds, press, type } = await fixture("approved");
  expect(request.claim).not.toHaveBeenCalled();
  await type("123456");
  await press(t("googleConfirm"));
  expect(save).toHaveBeenCalledWith("apx.pairing", JSON.stringify(creds));
  expect(onPaired).toHaveBeenCalledWith(creds);
  await ui.unmount();
  expect(request.cancel).not.toHaveBeenCalled();
});

test("an approval from the address alone cannot connect: the phone needs the code its computer shows", async () => {
  const { ui, request, save, onPaired, creds, press, type } = await fixture("approved");
  await ui.findByLabelText(t("googleCode"));
  expect(ui.queryByText(t("googleConfirm"))).toBeNull();
  await type("12345");
  expect(ui.queryByText(t("googleConfirm"))).toBeNull();
  await type("654321");
  await press(t("googleConfirm"));
  expect(await ui.findByText(t("googleCodeWrong"))).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  expect(onPaired).not.toHaveBeenCalled();
  expect(request.cancel).not.toHaveBeenCalled();
  expect(ui.getByText(request.phrase)).toBeVisible();
  await type("123456");
  await press(t("googleConfirm"));
  expect(save).toHaveBeenCalledWith("apx.pairing", JSON.stringify(creds));
  expect(onPaired).toHaveBeenCalledWith(creds);
  await ui.unmount();
});

test("the code boxes keep six digits only, and typing again clears the last wrong-code message", async () => {
  const { ui, press, type } = await fixture("approved");
  await type("12a4 5678");
  expect(ui.getByLabelText(t("googleCode"))).toHaveDisplayValue("124567");
  await type("654321");
  await press(t("googleConfirm"));
  expect(await ui.findByText(t("googleCodeWrong"))).toBeVisible();
  expect(ui.getByLabelText(t("googleCode"))).toHaveDisplayValue("");
  await type("1");
  expect(ui.queryByText(t("googleCodeWrong"))).toBeNull();
  await ui.unmount();
});

test("too many wrong codes say so and start over from the sign-in, without a key", async () => {
  const { ui, request, save, onPaired, press, type } = await fixture("approved");
  await type("000000");
  await press(t("googleConfirm"));
  expect(await ui.findByText(t("googleCodeLocked"))).toBeVisible();
  expect(ui.queryByText(request.phrase)).toBeNull();
  expect(ui.queryByLabelText(t("googleCode"))).toBeNull();
  expect(ui.getByRole("button", { name: t("googleSignIn") })).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  expect(onPaired).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a closed request offers a fresh sign-in without granting access", async () => {
  const { ui, request, save } = await fixture("closed");
  expect(await ui.findByText(t("googleClosed"))).toBeVisible();
  expect(request.claim).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a configured install lists Google first and opens only its own flow", async () => {
  const identify = jest.fn(async () => "fixture");
  jest.spyOn(google, "googleLinkConfig").mockReturnValue({
    native: { ...native, identify },
    config,
  });
  jest.spyOn(links, "discoverPhones").mockResolvedValue({ targets: [], request: jest.fn() });
  const ui = await chooser();
  const first = ui.getByRole("button", { name: t("googleMethod") });
  expect(ui.getAllByRole("button")[0]).toBe(first);
  expect(ui.getByRole("button", { name: t("scan") })).toBeVisible();
  expect(ui.getByRole("button", { name: t("pairManual") })).toBeVisible();
  await fireEvent.press(first);
  expect(ui.getByRole("button", { name: t("googleSwitch") })).toBeVisible();
  expect(ui.queryByText(t("scan"))).toBeNull();
  expect(ui.queryByLabelText(t("serverAddress"))).toBeNull();
  expect(identify).toHaveBeenCalledTimes(1);
  await ui.unmount();
});

test("an install with no settings for Google never names it", async () => {
  const ui = await chooser();
  expect(google.googleLinkConfig()).toBeUndefined();
  expect(ui.queryByText(/Google/)).toBeNull();
  expect(ui.getByRole("button", { name: t("scan") })).toBeVisible();
  await ui.unmount();
});

test("dismissing Google does not start discovery or show an error", async () => {
  const { ui, discover, onCancel } = await fixture("waiting", "cancel");
  expect(discover).not.toHaveBeenCalled();
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(ui.queryByRole("alert")).toBeNull();
  await ui.unmount();
});

test("canceling the native account picker returns to the method chooser without an error", async () => {
  const identify = jest.fn(async () => null);
  jest.spyOn(google, "googleLinkConfig").mockReturnValue({ native: { ...native, identify }, config });
  const discover = jest.spyOn(links, "discoverPhones");
  const ui = await chooser();
  await fireEvent.press(ui.getByRole("button", { name: t("googleMethod") }));
  expect(identify).toHaveBeenCalledTimes(1);
  expect(discover).not.toHaveBeenCalled();
  expect(ui.getByRole("button", { name: t("pairManual") })).toBeVisible();
  expect(ui.getByRole("button", { name: t("scan") })).toBeVisible();
  expect(ui.queryByRole("alert")).toBeNull();
  await ui.unmount();
});

test("an empty account can switch and one available computer goes straight to comparison", async () => {
  const { ui, press, setup, discover, target, start, request } = await fixture("waiting", "empty");
  expect(await ui.findByText(t("googleEmpty"))).toBeVisible();
  expect(start).not.toHaveBeenCalled();
  discover.mockResolvedValueOnce({ targets: [target], request: start });
  await press(t("googleSwitch"));
  expect(setup.native.identify).toHaveBeenCalledTimes(2);
  expect(await ui.findByText(request.phrase)).toBeVisible();
  expect(start).toHaveBeenCalledWith(target);
  await ui.unmount();
});

test("several computers require a choice by host name", async () => {
  const { ui, start, press, second } = await fixture("waiting", "many");
  expect(await ui.findByText("apx.example.com")).toBeVisible();
  expect(start).not.toHaveBeenCalled();
  await press("work.example.com");
  expect(start).toHaveBeenCalledWith(second);
  await ui.unmount();
});

test("failed secure storage never opens the workspace", async () => {
  const { ui, save, onPaired, press, type } = await fixture("approved");
  save.mockRejectedValueOnce(new Error("storage unavailable"));
  await type("123456");
  await press(t("googleConfirm"));
  expect(await ui.findByText(t("googleFailed"))).toBeVisible();
  expect(onPaired).not.toHaveBeenCalled();
  await ui.unmount();
});

test("a network failure never reports that the owner rejected the phone", async () => {
  const { ui, save, request } = await fixture("offline");
  expect(await ui.findByText(t("googleFailed"))).toBeVisible();
  expect(ui.queryByText(t("googleClosed"))).toBeNull();
  expect(request.cancel).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  await ui.unmount();
});

test("Back during Google comparison cancels once and returns to the preserved manual draft", async () => {
  const { ui, press, request, save, onPaired, target } = await fixture("waiting", "chooser");
  expect(await ui.findByText(request.phrase)).toBeVisible();
  await press(t("back"));
  expect(request.cancel).toHaveBeenCalledTimes(1);
  expect(ui.queryByText(request.phrase)).toBeNull();
  await press(t("pairManual"));
  expect(ui.getByLabelText(t("serverAddress"))).toHaveDisplayValue(target.url);
  expect(save).not.toHaveBeenCalled();
  expect(onPaired).not.toHaveBeenCalled();
  await ui.unmount();
  expect(request.cancel).toHaveBeenCalledTimes(1);
});
