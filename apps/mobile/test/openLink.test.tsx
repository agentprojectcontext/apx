import { Alert, Linking } from "react-native";
import { t } from "../src/i18n";
import type { ApxClient } from "../src/protocol";
import { openLink } from "../src/ui/openLink";

jest.mock("expo-crypto", () => ({ randomUUID: () => "key" }));

const HERE = "http://127.0.0.1:8763/armado.html#punta";
const THERE = "https://box.tail0.ts.net:8763/armado.html#punta";

test("a page of the computer opens at the address that reaches it, and says why when it cannot", async () => {
  const opened = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
  const told = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const call = jest.fn(async (): Promise<unknown> => ({ url: THERE }));
  const client = { call } as unknown as ApxClient;
  await openLink(HERE, client);
  expect(call).toHaveBeenCalledWith("pages.open", { url: HERE, here: false }, "key");
  expect(opened).toHaveBeenLastCalledWith(THERE);
  await openLink("https://example.com/", client);
  expect(call).toHaveBeenCalledTimes(1);
  expect(opened).toHaveBeenLastCalledWith("https://example.com/");
  call.mockResolvedValue({ problem: "down" });
  await openLink(HERE, client);
  expect(told).toHaveBeenCalledWith(t("pageDown"));
  expect(opened).toHaveBeenCalledTimes(2);
});
