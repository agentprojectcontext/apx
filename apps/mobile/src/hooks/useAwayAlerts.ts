import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { nativeVoice } from "../../modules/apx-voice";
import { soundPrefs } from "../sounds";

/** Whether this phone stays connected with the app closed, and whether the system lets it while the phone sleeps. */
export function useAwayAlerts() {
  const [on, setOn] = useState(nativeVoice.alerts);
  const [unrestricted, setUnrestricted] = useState(nativeVoice.unrestricted);
  useEffect(() => {
    // Back from the system's own question.
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") setUnrestricted(nativeVoice.unrestricted());
    });
    return () => sub.remove();
  }, []);
  const set = (next: boolean) => {
    nativeVoice.setAlerts(next, soundPrefs().notice);
    setOn(nativeVoice.alerts());
    if (next && !nativeVoice.unrestricted()) nativeVoice.askUnrestricted();
  };
  return { on, unrestricted, set };
}
