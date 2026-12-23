import { act, renderHook, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";
import type { VoiceSnapshot } from "../modules/apx-voice";
import { useCallsReady } from "../src/hooks/useCallsReady";
import type { ApxClient } from "../src/protocol";
import { deferred } from "./transport.test-support";

let mockVoice: ((state: VoiceSnapshot) => void) | undefined;
jest.mock("../modules/apx-voice", () => ({
  hasNativeVoice: true,
  nativeVoice: {
    state: () => ({ phase: "off", live: false }),
    onState: (listener: typeof mockVoice) => {
      mockVoice = listener;
      return { remove: () => (mockVoice = undefined) };
    },
  },
}));

let app: ((state: AppStateStatus) => void) | undefined;
beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    app = listener as typeof app;
    return { remove: () => (app = undefined) };
  });
});

const mount = async (call: jest.Mock) => {
  const client = { call } as unknown as ApxClient;
  return renderHook(({ online }: { online: boolean }) => useCallsReady(client, online), {
    initialProps: { online: true },
  });
};

test("asks again when the app comes back, so the button follows a voice that stopped or started meanwhile", async () => {
  const call = jest.fn().mockResolvedValue({ ready: false });
  const hook = await mount(call);
  await waitFor(() => expect(hook.result.current).toBe(false));
  call.mockResolvedValue({ ready: true });
  await act(async () => app?.("background"));
  expect(call).toHaveBeenCalledTimes(1);
  await act(async () => app?.("active"));
  await waitFor(() => expect(hook.result.current).toBe(true));
});

test("asks again when a call ends, not while it goes on", async () => {
  const call = jest.fn().mockResolvedValue({ ready: true });
  const hook = await mount(call);
  await waitFor(() => expect(hook.result.current).toBe(true));
  call.mockRejectedValue(new Error("no voice"));
  await act(async () => mockVoice?.({ phase: "connecting", live: true }));
  await act(async () => mockVoice?.({ phase: "connecting", live: true, problem: "engine" }));
  expect(call).toHaveBeenCalledTimes(1);
  await act(async () => mockVoice?.({ phase: "off", live: false, problem: "engine" }));
  await waitFor(() => expect(hook.result.current).toBe(false));
  expect(call).toHaveBeenCalledTimes(2);
});

test("a late answer does not undo a newer one, and nothing is asked while the core is away", async () => {
  const slow = deferred<{ ready: boolean }>();
  const call = jest.fn().mockReturnValueOnce(slow.promise).mockResolvedValue({ ready: true });
  const hook = await mount(call);
  await act(async () => app?.("active"));
  await waitFor(() => expect(hook.result.current).toBe(true));
  await act(async () => slow.resolve({ ready: false }));
  expect(hook.result.current).toBe(true);
  await hook.rerender({ online: false });
  expect(app).toBeUndefined();
  expect(mockVoice).toBeUndefined();
  await hook.unmount();
});
