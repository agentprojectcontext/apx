import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Platform } from "react-native";
import { type DictationWords, nativeDictation } from "../../modules/apx-dictation";
import { t } from "../i18n";
import { dictationPreview } from "../ui/dictationPreview";
import { reducedMotion } from "../ui/motion";

type State = "idle" | "starting" | "recording" | "transcribing";
type Timer = ReturnType<typeof setTimeout>;
const previewClock = { schedule: setTimeout, cancel: clearTimeout };
const STOP_TIMEOUT = 5_000;
const RECORDING_LIMIT = 90_000;
let nextSession = 0;

type Take = {
  session: number;
  scope: string;
  state: Exclude<State, "idle">;
  send: boolean;
  confirmed: string;
  partial: string;
  recovered: boolean;
  segmentStarted: number;
  quickMisses: number;
  preview: ReturnType<typeof dictationPreview<Timer>>;
  timer?: Timer;
  askingPermission?: boolean;
  resume?: () => void;
};

/** The microphone and all hypotheses stay on the phone. Only the final words can reach the composer. */
export function useLocalDictation(scope: string, onWords: (words: string, send: boolean) => void) {
  const [state, setState] = useState<State>("idle");
  const [heard, setHeard] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const current = useRef<Take | undefined>(undefined);
  const deliver = useRef(onWords);
  deliver.current = onWords;

  const reset = useCallback((take: Take, silent = false) => {
    if (current.current !== take) return false;
    current.current = undefined;
    take.resume?.();
    take.preview.cancel();
    clearTimeout(take.timer);
    if (!silent) {
      setHeard("");
      setConfirmed("");
      setState("idle");
    }
    return true;
  }, []);
  const cancel = useCallback(
    (take: Take, silent = false) => {
      if (reset(take, silent)) void nativeDictation?.cancel(take.session).catch(() => undefined);
    },
    [reset],
  );
  const problem = useCallback(
    (take: Take, reason: string) => {
      if (current.current !== take) return;
      cancel(take);
      const draft = [take.confirmed, take.partial].filter(Boolean).join(" ");
      if (reason !== "cancelled" && draft) deliver.current(draft, false);
      if (reason !== "cancelled")
        Alert.alert(
          t("dictate"),
          t(
            reason === "denied"
              ? "dictationDenied"
              : reason === "unavailable"
                ? "dictationUnavailable"
                : "dictationFailed",
          ),
        );
    },
    [cancel],
  );

  useEffect(() => {
    setHeard("");
    setConfirmed("");
    setState("idle");
    const words = nativeDictation?.addListener("words", (event: DictationWords) => {
      const take = current.current;
      if (!take || take.scope !== scope || take.session !== event.session) return;
      const words = event.text.trim();
      if (event.state === "partial") {
        if (take.state === "recording" && words) {
          take.partial = words;
          take.preview.update(words);
        }
      } else if (event.state === "final") {
        // A no-match can follow a useful partial. Keep it for review, never send it as a final.
        if (!words && take.partial) take.recovered = true;
        const text = [take.confirmed, words || take.partial].filter(Boolean).join(" ");
        // Android ends a recognition session at a pause, not necessarily the user's dictation.
        if (Platform.OS === "android" && take.state === "recording" && nativeDictation) {
          if (AppState.currentState !== "active") return cancel(take);
          const now = Date.now();
          take.quickMisses = !words && !take.partial && now - take.segmentStarted < 800 ? take.quickMisses + 1 : 0;
          take.partial = "";
          if (take.quickMisses >= 3) return problem(take, "error");
          take.confirmed = text;
          setConfirmed(text);
          take.preview.update("");
          take.segmentStarted = now;
          const session = ++nextSession;
          take.session = session;
          void nativeDictation.start(session).then(
            (result) => {
              if (session === take.session && result !== "started") problem(take, result);
            },
            () => {
              if (session === take.session) problem(take, "error");
            },
          );
          return;
        }
        reset(take);
        if (text) deliver.current(text, take.send && !take.recovered);
      } else problem(take, event.state);
    });
    const lifecycle = AppState.addEventListener("change", (status) => {
      const take = current.current;
      if (!take) return;
      if (status === "active") take.resume?.();
      if (status === "background" && !take.askingPermission) cancel(take);
    });
    return () => {
      words?.remove();
      lifecycle.remove();
      if (current.current) cancel(current.current, true);
    };
  }, [scope, cancel, problem, reset]);

  const stop = (send = false) => {
    const take = current.current;
    if (!take || take.state === "starting") return;
    take.send ||= send;
    if (take.state === "transcribing") return;
    take.state = "transcribing";
    take.preview.flush();
    setState("transcribing");
    clearTimeout(take.timer);
    take.timer = setTimeout(() => problem(take, "error"), STOP_TIMEOUT);
    void nativeDictation?.stop(take.session).catch(() => problem(take, "error"));
  };

  const start = async () => {
    if (current.current) return;
    if (!nativeDictation) return Alert.alert(t("dictate"), t("dictationUnavailable"));
    const take: Take = {
      session: ++nextSession,
      scope,
      state: "starting",
      send: false,
      confirmed: "",
      partial: "",
      recovered: false,
      quickMisses: 0,
      segmentStarted: Date.now(),
      preview: dictationPreview(setHeard, reducedMotion, previewClock),
    };
    current.current = take;
    setState("starting");
    Keyboard.dismiss();
    try {
      // Android can pause the activity even when requesting an already granted permission.
      let permission = await getRecordingPermissionsAsync();
      if (current.current !== take) return;
      if (!permission.granted && permission.canAskAgain) {
        take.askingPermission = true;
        permission = await requestRecordingPermissionsAsync();
        take.askingPermission = false;
        if (current.current !== take) return;
        // The permission result can race the resume event. Never start behind another app.
        if (AppState.currentState !== "active") {
          await new Promise<void>((resolve) => {
            take.resume = resolve;
            take.timer = setTimeout(() => cancel(take), 1500);
          });
          clearTimeout(take.timer);
          take.resume = undefined;
          if (current.current !== take) return;
        }
      }
      if (AppState.currentState !== "active") return cancel(take);
      if (!permission.granted) return problem(take, "denied");
      const result = await nativeDictation.start(take.session);
      if (current.current !== take) return;
      if (result !== "started") return problem(take, result);
      take.state = "recording";
      setState("recording");
      take.timer = setTimeout(() => {
        if (current.current === take) stop();
      }, RECORDING_LIMIT);
    } catch {
      problem(take, "error");
    }
  };
  return { state, heard, confirmed, start, stop };
}
