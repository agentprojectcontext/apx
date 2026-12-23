import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { hasNativeVoice, nativeVoice } from "../../modules/apx-voice";
import type { ApxClient } from "../protocol";

/**
 * Whether the computer can carry a call now; undefined until it says. Its voice can stop or start at any time and the
 * center button's icon is the only sign of it, so it is asked again when the core comes back, when the app does and when
 * a call ends.
 */
export function useCallsReady(client: ApxClient, online: boolean): boolean | undefined {
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    if (!hasNativeVoice || !online) return;
    let latest = 0;
    const ask = () => {
      const mine = ++latest;
      client
        .call("calls.status", {})
        .then((result) => mine === latest && setReady(result.ready === true))
        .catch(() => mine === latest && setReady(false));
    };
    ask();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") ask();
    });
    let live = nativeVoice.state().live;
    const voice = nativeVoice.onState((state) => {
      if (live && !state.live) ask();
      live = state.live;
    });
    return () => {
      latest = -1;
      app.remove();
      voice?.remove();
    };
  }, [client, online]);
  return ready;
}
