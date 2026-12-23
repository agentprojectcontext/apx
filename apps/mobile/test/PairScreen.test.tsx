import { act, fireEvent, render } from "@testing-library/react-native";
import * as Camera from "expo-camera";
import * as SecureStore from "expo-secure-store";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { t } from "../src/i18n";
import { PairScreen } from "../src/PairScreen";

jest.mock("expo-camera", () => {
  const { createElement } = jest.requireActual("react");
  const { View } = jest.requireActual("react-native");
  return {
    CameraView: jest.fn((props: object) => createElement(View, { ...props, testID: "camera" })),
    useCameraPermissions: jest.fn(),
  };
});

const permission = { granted: false, canAskAgain: true, status: "undetermined", expires: "never" };
const requestCamera = jest.fn(async () => ({ ...permission, granted: true }));

beforeEach(() => {
  jest
    .mocked(Camera.useCameraPermissions)
    .mockReturnValue([
      permission as Camera.PermissionResponse,
      requestCamera as ReturnType<typeof Camera.useCameraPermissions>[1],
      jest.fn(),
    ]);
  requestCamera.mockClear();
});

async function screen(onPaired = jest.fn(), link?: string) {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 640 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <PairScreen link={link} onPaired={onPaired} />
    </SafeAreaProvider>,
  );
}

test("the initial method chooser hides address fields and does not request the camera", async () => {
  const ui = await screen();
  expect(ui.getByRole("button", { name: t("scan") })).toBeVisible();
  expect(ui.getByRole("button", { name: t("pairManual") })).toBeVisible();
  expect(ui.queryByLabelText(t("serverAddress"))).toBeNull();
  expect(ui.queryByLabelText(t("pairingCode"))).toBeNull();
  expect(requestCamera).not.toHaveBeenCalled();
  await ui.unmount();
});

test("the heading stays while a method opens under it, named by the line above", async () => {
  const ui = await screen();
  const heading = `${t("pairHeading")}\n${t("pairHeadingEnd")}`;
  expect(ui.getByRole("header")).toHaveTextContent(heading);
  expect(ui.getByText(t("pairKicker"))).toBeVisible();
  expect(ui.getByText(t("pairChoose"))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  expect(ui.getByRole("header")).toHaveTextContent(heading);
  expect(ui.queryByText(t("pairKicker"))).toBeNull();
  expect(ui.queryByText(t("pairChoose"))).toBeNull();
  expect(ui.getAllByText(t("pairManual")).length).toBe(1);
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(ui.getByText(t("pairKicker"))).toBeVisible();
  expect(ui.getByRole("button", { name: t("scan") })).toBeVisible();
  await ui.unmount();
});

test("only the selected method opens, drafts survive switching and closing never pairs", async () => {
  const fetch = jest.spyOn(globalThis, "fetch");
  const save = jest.spyOn(SecureStore, "setItemAsync");
  const ui = await screen();
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  await fireEvent.changeText(ui.getByLabelText(t("serverAddress")), "https://core.example.com");
  await fireEvent.changeText(ui.getByLabelText(t("pairingCode")), "ABCD2345");
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  await fireEvent.press(ui.getByRole("button", { name: t("scan") }));
  expect(ui.queryByLabelText(t("serverAddress"))).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  expect(ui.getByLabelText(t("serverAddress"))).toHaveDisplayValue("https://core.example.com");
  expect(ui.getByLabelText(t("pairingCode"))).toHaveDisplayValue("ABCD2345");
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(ui.queryByLabelText(t("serverAddress"))).toBeNull();
  expect(save).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  await ui.unmount();
});

test("denied camera permission opens system settings only after selecting scan", async () => {
  jest
    .mocked(Camera.useCameraPermissions)
    .mockReturnValue([
      { ...permission, canAskAgain: false } as Camera.PermissionResponse,
      requestCamera as ReturnType<typeof Camera.useCameraPermissions>[1],
      jest.fn(),
    ]);
  const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  const ui = await screen();
  expect(settings).not.toHaveBeenCalled();
  await act(() => fireEvent.press(ui.getByRole("button", { name: t("scan") })));
  expect(settings).not.toHaveBeenCalled();
  expect(ui.getByText(t("pairCameraSettings"))).toBeVisible();
  await fireEvent.press(ui.getByRole("button", { name: t("openSettings") }));
  expect(settings).toHaveBeenCalledTimes(1);
  expect(requestCamera).not.toHaveBeenCalled();
  await ui.unmount();
});

function pairingServer(error?: string) {
  const creds = { url: "https://core.example.com", token: "phone-test-key", device: "dev_phone" };
  jest.spyOn(SecureStore, "setItemAsync").mockResolvedValue(undefined);
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(
    async (input) =>
      ({
        ok: !error || String(input).endsWith("/health"),
        json: async () =>
          String(input).endsWith("/health")
            ? {}
            : error
              ? { ok: false, error: { code: "unauthorized", message: error } }
              : { ok: true, result: { token: creds.token, device: { id: creds.device } } },
      }) as Response,
  );
  return { creds, fetch };
}

test("the expanded manual form pairs through the existing service and hands off saved credentials", async () => {
  const { creds, fetch } = pairingServer();
  const paired = jest.fn();
  const ui = await screen(paired);
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  expect(ui.getByRole("button", { name: t("pair") })).toBeDisabled();
  await fireEvent.changeText(ui.getByLabelText(t("serverAddress")), creds.url);
  await fireEvent.changeText(ui.getByLabelText(t("pairingCode")), "ABCD2345");
  await fireEvent.press(ui.getByRole("button", { name: t("pair") }));
  expect(paired).toHaveBeenCalledWith(creds);
  expect(fetch.mock.calls.find(([url]) => String(url).endsWith("/rpc/devices.pair"))).toBeDefined();
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith("apx.pairing", JSON.stringify(creds));
  await ui.unmount();
});

test("QR scanning ignores unrelated codes, pairs a valid code and closes the camera", async () => {
  jest
    .mocked(Camera.useCameraPermissions)
    .mockReturnValue([
      { ...permission, granted: true } as Camera.PermissionResponse,
      requestCamera as ReturnType<typeof Camera.useCameraPermissions>[1],
      jest.fn(),
    ]);
  const { creds, fetch } = pairingServer();
  const paired = jest.fn();
  const ui = await screen(paired);
  await fireEvent.press(ui.getByRole("button", { name: t("scan") }));
  await fireEvent(ui.getByTestId("camera"), "barcodeScanned", { data: "https://example.com" });
  expect(fetch).not.toHaveBeenCalled();
  await fireEvent(ui.getByTestId("camera"), "barcodeScanned", {
    data: `apx://pair?c=ABCD2345&u=${encodeURIComponent(creds.url)}`,
  });
  expect(paired).toHaveBeenCalledWith(creds);
  expect(ui.queryByTestId("camera")).toBeNull();
  expect(ui.queryByLabelText(t("serverAddress"))).toBeNull();
  await ui.unmount();
});

test("keyboard submit refuses an incomplete form and a pasted full link needs no second code", async () => {
  const { creds, fetch } = pairingServer();
  const paired = jest.fn();
  const ui = await screen(paired);
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  await fireEvent(ui.getByLabelText(t("pairingCode")), "submitEditing");
  expect(fetch).not.toHaveBeenCalled();
  expect(paired).not.toHaveBeenCalled();
  await fireEvent.changeText(
    ui.getByLabelText(t("serverAddress")),
    `apx://pair?c=ABCD2345&u=${encodeURIComponent(creds.url)}`,
  );
  expect(ui.getByRole("button", { name: t("pair") })).not.toBeDisabled();
  expect(ui.getByLabelText(t("pairingCode"))).toHaveDisplayValue("");
  await fireEvent(ui.getByLabelText(t("pairingCode")), "submitEditing");
  expect(paired).toHaveBeenCalledWith(creds);
  await ui.unmount();
});

async function failedManual() {
  const { creds } = pairingServer("Code expired");
  const ui = await screen();
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  await fireEvent.changeText(ui.getByLabelText(t("serverAddress")), creds.url);
  await fireEvent.changeText(ui.getByLabelText(t("pairingCode")), "ABCD2345");
  await fireEvent.press(ui.getByRole("button", { name: t("pair") }));
  expect(ui.getByRole("alert")).toHaveTextContent(t("badCode"));
  return { ui, creds };
}

test("a manual failure stays with its form and never appears in the denied-camera method", async () => {
  jest
    .mocked(Camera.useCameraPermissions)
    .mockReturnValue([
      { ...permission, canAskAgain: false } as Camera.PermissionResponse,
      requestCamera as ReturnType<typeof Camera.useCameraPermissions>[1],
      jest.fn(),
    ]);
  const { ui, creds } = await failedManual();
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  expect(ui.queryByRole("alert")).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("scan") }));
  expect(ui.getByText(t("pairCameraSettings"))).toBeVisible();
  expect(ui.queryByRole("alert")).toBeNull();
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  expect(ui.getByLabelText(t("serverAddress"))).toHaveDisplayValue(creds.url);
  expect(ui.getByLabelText(t("pairingCode"))).toHaveDisplayValue("ABCD2345");
  expect(ui.getByRole("alert")).toHaveTextContent(t("badCode"));
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  await ui.unmount();
});

test("the code error follows its field, before the submit action and final help", async () => {
  const { ui } = await failedManual();
  const layout = JSON.stringify(ui.toJSON());
  const code = layout.indexOf(JSON.stringify(t("pairingCode")));
  const error = layout.indexOf(JSON.stringify(t("badCode")));
  const action = layout.indexOf(JSON.stringify(t("pair")));
  const help = layout.indexOf(JSON.stringify(t("pairHelp")));
  expect(code).toBeGreaterThanOrEqual(0);
  expect(error).toBeGreaterThan(code);
  expect(action).toBeGreaterThan(error);
  expect(help).toBeGreaterThan(action);
  await ui.unmount();
});

test("a QR failure does not become a manual-form error", async () => {
  jest
    .mocked(Camera.useCameraPermissions)
    .mockReturnValue([
      { ...permission, granted: true } as Camera.PermissionResponse,
      requestCamera as ReturnType<typeof Camera.useCameraPermissions>[1],
      jest.fn(),
    ]);
  const { creds } = pairingServer("Code expired");
  const ui = await screen();
  await fireEvent.press(ui.getByRole("button", { name: t("scan") }));
  await fireEvent(ui.getByTestId("camera"), "barcodeScanned", {
    data: `apx://pair?c=ABCD2345&u=${encodeURIComponent(creds.url)}`,
  });
  expect(ui.getByRole("alert")).toHaveTextContent(t("badCode"));
  await fireEvent.press(ui.getByRole("button", { name: t("back") }));
  await fireEvent.press(ui.getByRole("button", { name: t("pairManual") }));
  expect(ui.queryByRole("alert")).toBeNull();
  expect(ui.getByLabelText(t("serverAddress"))).toHaveDisplayValue("");
  await ui.unmount();
});

test("an incoming pairing link follows its direct flow without opening the manual form", async () => {
  const { creds, fetch } = pairingServer();
  const paired = jest.fn();
  const ui = await screen(paired, `apx://pair?c=ABCD2345&u=${encodeURIComponent(creds.url)}`);
  expect(paired).toHaveBeenCalledWith(creds);
  expect(ui.queryByLabelText(t("serverAddress"))).toBeNull();
  expect(requestCamera).not.toHaveBeenCalled();
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/rpc/devices.pair"))).toHaveLength(1);
  await ui.unmount();
});
