import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { t } from "../i18n";
import type { ApxClient } from "../protocol";
import type { Attachment } from "./useAttachments";

const MIME = "audio/mp4";

/**
 * A voice note as the panel does it: stopping turns it into words in the field, to read before sending, and the audio is
 * not attached. Sending while it records or while it is being turned into words sends the audio itself at once. When
 * nothing can transcribe it, the audio goes attached, so what was said is not lost.
 */
export function useVoiceNote({
  client,
  threadId,
  upload,
  onWords,
}: {
  client: ApxClient;
  /** Undefined for a new chat not made yet: the audio goes with its first message. */
  threadId: string | undefined;
  upload: (uri: string, name: string, mime: string) => Promise<Attachment | undefined>;
  /** The transcript, for the composer to put in its field. */
  onWords?: (words: string) => void;
}) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const status = useAudioRecorderState(recorder, 250);
  const [state, setState] = useState<"idle" | "recording" | "transcribing" | "sending">("idle");
  // Counts the notes: words that come back after their audio was sent or dropped belong to an earlier one.
  const turn = useRef(0);
  /** The recording being turned into words, for a send that does not wait for them. */
  const heard = useRef<Promise<string | undefined> | undefined>(undefined);
  /** False when the microphone was refused: nothing records. */
  const start = useCallback(
    async (cancelled: () => boolean = () => false): Promise<boolean> => {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t("voiceNote"), t("micDenied"));
        return false;
      }
      if (cancelled()) return false;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!cancelled()) await recorder.prepareToRecordAsync();
      if (cancelled()) {
        await recorder.stop().catch(() => undefined);
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        return false;
      }
      turn.current++;
      recorder.record();
      setState("recording");
      return true;
    },
    [recorder],
  );
  const finish = useCallback(async (): Promise<string | undefined> => {
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    return recorder.uri ?? undefined;
  }, [recorder]);
  const transcribe = useCallback(
    (source: { media_id: string } | { data: string; mime: string }) =>
      client
        .call("media.transcribe", { ...source, ...(threadId ? { thread: threadId } : {}) })
        .then((r) => r.text.trim())
        .catch(() => undefined),
    [client, threadId],
  );
  const attach = useCallback((uri: string) => upload(uri, `${t("voiceNote")}.m4a`, MIME), [upload]);
  /** Stops, and leaves the words in the field. */
  const stop = useCallback(async () => {
    const mine = turn.current;
    setState("transcribing");
    heard.current = finish();
    try {
      const uri = await heard.current;
      if (mine !== turn.current || !uri) return;
      const words = await new File(uri)
        .base64()
        .then((data) => transcribe({ data, mime: MIME }))
        .catch(() => undefined);
      if (mine !== turn.current) return;
      if (words) onWords?.(words);
      // Silence has no words, and nothing to keep.
      else if (words === undefined) await attach(uri);
    } finally {
      if (mine === turn.current) {
        heard.current = undefined;
        setState("idle");
      }
    }
  }, [finish, transcribe, attach, onWords]);
  /** Stops if it still records, and gives the audio to send now, without waiting for its words. */
  const take = useCallback(async (): Promise<Attachment | undefined> => {
    const waiting = heard.current;
    turn.current++;
    heard.current = undefined;
    setState("sending");
    try {
      const uri = await (waiting ?? finish());
      return uri ? await attach(uri) : undefined;
    } finally {
      setState("idle");
    }
  }, [finish, attach]);
  /** The uploaded audio and what was heard in it; nothing when the recording or its upload failed. */
  const note = useCallback(async (): Promise<{ audio: string; words?: string } | undefined> => {
    try {
      const uri = await finish();
      if (!uri) return undefined;
      setState("transcribing");
      const audio = await attach(uri);
      if (!audio?.id) return undefined;
      const words = await transcribe({ media_id: audio.id });
      return { audio: audio.id, ...(words ? { words } : {}) };
    } finally {
      setState("idle");
    }
  }, [finish, attach, transcribe]);
  /** Drops the recording: nothing is uploaded. */
  const cancel = useCallback(async () => {
    turn.current++;
    heard.current = undefined;
    await recorder.stop().catch(() => undefined);
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    setState("idle");
  }, [recorder]);
  return { state, seconds: Math.floor((status.durationMillis ?? 0) / 1000), start, stop, take, note, cancel };
}
