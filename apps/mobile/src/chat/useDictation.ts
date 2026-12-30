import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Platform } from "react-native";
import { type DictationWords, nativeDictation } from "../../modules/apx-dictation";
import { t } from "../i18n";
import type { ApxClient } from "../protocol";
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
  drafts: string[];
  tiny: boolean;
  localOnly: boolean;
  index: number;
  listening: boolean;
  live: boolean;
  ended: boolean;
  failed: boolean;
  queue: Promise<void>;
  cancelLive: AbortController;
  cancelFinal: AbortController;
  client: ApxClient;
  thread: string | undefined;
  preview: ReturnType<typeof dictationPreview<Timer>>;
  timer?: Timer;
  askingPermission?: boolean;
  resume?: () => void;
};

const words = (take: Take) => take.drafts.filter(Boolean).join(" ").trim();

/** Android streams WAV snapshots to the paired APX. iOS still supplies on-device words. */
export function useDictation(
  scope: string,
  client: ApxClient,
  online: boolean,
  thread: string | undefined,
  onWords: (words: string, send: boolean) => void,
) {
  const [state, setState] = useState<State>("idle");
  const [heard, setHeard] = useState("");
  const [pendingWindow, setPendingWindow] = useState<number | null>(null);
  const current = useRef<Take | undefined>(undefined);
  const connected = useRef(online);
  connected.current = online;
  useEffect(() => {
    const take = current.current;
    if (online || !take?.tiny) return;
    take.localOnly = true;
    take.cancelFinal.abort();
  }, [online]);
  const deliver = useRef(onWords);
  deliver.current = onWords;

  const reset = useCallback((take: Take, silent = false) => {
    if (current.current !== take) return false;
    current.current = undefined;
    take.resume?.();
    take.preview.cancel();
    take.cancelLive.abort();
    take.cancelFinal.abort();
    clearTimeout(take.timer);
    if (!silent) {
      setHeard("");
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
      if (reason === "cancelled") return;
      const draft = words(take);
      if (draft) deliver.current(draft, false);
      Alert.alert(
        t("dictate"),
        t(
          reason === "denied"
            ? "dictationDenied"
            : reason === "unavailable" || reason === "busy"
              ? "dictationUnavailable"
              : "dictationFailed",
        ),
      );
    },
    [cancel],
  );

  useEffect(() => {
    setHeard("");
    setState("idle");
    const finish = (take: Take) => {
      if (take.failed && !take.tiny) return problem(take, "error");
      const final = words(take);
      const draftOnly = take.tiny && (take.failed || take.localOnly || !connected.current);
      if (reset(take) && final) deliver.current(final, take.send && !draftOnly);
    };
    const listener = nativeDictation?.addListener("words", (event: DictationWords) => {
      const take = current.current;
      if (!take || take.scope !== scope || event.session !== take.session || take.ended) return;
      if (event.state === "partial" || event.state === "final") {
        const text = event.text.trim();
        if (text) take.drafts[0] = text;
        if (event.state === "final") {
          take.failed = !text && !!words(take);
          finish(take);
        } else if (take.state === "recording" && text) take.preview.update(text);
        return;
      }
      const index = take.index;
      if (event.state === "local") {
        if (!take.tiny) return;
        take.drafts[index] = event.text.trim();
        take.preview.update(words(take), "local");
        return;
      }
      if (event.state === "speech") {
        setPendingWindow(index);
        return;
      }
      if (event.state !== "preview" && event.state !== "piece" && event.state !== "end")
        return problem(take, event.state);
      if (event.data && event.state !== "end") setPendingWindow(index);
      const data = event.data;
      const mime = "audio/wav";
      if (event.state === "preview") {
        if (!data || !take.live || take.listening || take.state !== "recording") return;
        take.listening = true;
        void take.client
          .withSignal(take.cancelLive.signal)
          .call("media.listen", { data, mime })
          .then(({ text, live }) => {
            if (current.current !== take || take.state !== "recording" || take.index !== index) return;
            take.live = live;
            if (!text.trim()) return;
            take.drafts[index] = text.trim();
            take.preview.update(words(take));
          })
          .catch(() => {
            /* Keep the previous draft until the next snapshot. */
          })
          .finally(() => {
            take.listening = false;
          });
        return;
      }
      // Reserve a separate slot now: a correction cannot overwrite the next live sentence.
      take.index++;
      if (take.tiny) {
        if (event.text?.trim()) take.drafts[index] = event.text.trim();
        else if (take.drafts[index]) take.failed = true;
        take.preview.update(words(take));
      }
      if (event.state === "end") {
        clearTimeout(take.timer);
        take.ended = true;
        take.state = "transcribing";
        take.cancelLive.abort();
        take.preview.flush();
        setState("transcribing");
        if (take.tiny) {
          // No late result can revise the editor once the local draft has been handed back.
          take.timer = setTimeout(() => {
            take.failed = true;
            finish(take);
          }, STOP_TIMEOUT);
        }
      }
      take.queue = take.queue.then(async () => {
        if (current.current !== take) return;
        if (data && !take.localOnly && (!take.tiny || connected.current)) {
          try {
            const result = await take.client
              .withSignal(take.cancelFinal.signal)
              .call("media.transcribe", { data, mime, ...(take.thread ? { thread: take.thread } : {}) });
            if (current.current !== take) return;
            const text = result.text.trim();
            if (text) take.drafts[index] = text;
            else if (take.drafts[index]) take.failed = true;
          } catch {
            if (current.current !== take) return;
            take.failed = true;
          }
        } else if (take.drafts[index]) take.failed = true;
        if (event.state === "end") finish(take);
        else {
          // A delayed correction must not hide the next phrase's typing indicator.
          setPendingWindow((pending) => (pending === index ? null : pending));
          take.preview.update(words(take));
        }
      });
    });
    const lifecycle = AppState.addEventListener("change", (status) => {
      const take = current.current;
      if (!take) return;
      if (status === "active") take.resume?.();
      if (status === "background" && !take.askingPermission) cancel(take);
    });
    return () => {
      listener?.remove();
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
    take.cancelLive.abort();
    take.preview.flush();
    setState("transcribing");
    clearTimeout(take.timer);
    take.timer = setTimeout(() => problem(take, "error"), STOP_TIMEOUT);
    void nativeDictation?.stop(take.session).catch(() => problem(take, "error"));
  };

  const tiny = Platform.OS === "android" && !!nativeDictation?.hasTiny;
  const start = async (localOnly: boolean) => {
    if (current.current) return;
    if (Platform.OS === "android" && !online && !tiny) return Alert.alert(t("dictate"), t("dictationOffline"));
    if (!nativeDictation) return Alert.alert(t("dictate"), t("dictationUnavailable"));
    const take: Take = {
      session: ++nextSession,
      scope,
      client,
      thread,
      state: "starting",
      send: false,
      drafts: [],
      tiny,
      localOnly: tiny && (localOnly || !online),
      index: 0,
      listening: false,
      live: !tiny,
      ended: false,
      failed: false,
      queue: Promise.resolve(),
      cancelLive: new AbortController(),
      cancelFinal: new AbortController(),
      preview: dictationPreview(setHeard, reducedMotion, previewClock),
    };
    current.current = take;
    setPendingWindow(null);
    setState("starting");
    Keyboard.dismiss();
    try {
      let permission = await getRecordingPermissionsAsync();
      if (current.current !== take) return;
      if (!permission.granted && permission.canAskAgain) {
        take.askingPermission = true;
        permission = await requestRecordingPermissionsAsync();
        take.askingPermission = false;
        if (current.current !== take) return;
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
      if (current.current !== take || take.ended) return;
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
  return {
    state,
    heard,
    waiting: pendingWindow !== null,
    start: () => start(false),
    startLocal: tiny ? () => start(true) : undefined,
    stop,
  };
}
