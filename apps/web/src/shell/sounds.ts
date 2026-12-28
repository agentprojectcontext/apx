// The panel's own sounds (this device only): a chime when an audio ends, a sound when a notice arrives; each can be
// muted in Config › Sounds. Loaded with the first one played (data/ would put it in the panel's first script).
import type { NotificationKind } from "@apx/protocol";
import audioEndUrl from "../assets/sounds/audio-end.mp3";
import messageUrl from "../assets/sounds/message.mp3";
import { soundsFor } from "../data/noticeSound.ts";
import { prefs } from "../data/prefs.ts";

function play(url: string): void {
  // A browser that has not seen a click yet refuses to play: that one sound is lost, nothing else.
  void new Audio(url).play().catch(() => {});
}

/** After a voice note or read-aloud finishes. */
export function audioEnded(): void {
  if (prefs.get().audioEndSound) play(audioEndUrl);
}

/** For a notice that just arrived. */
export function noticeArrived(kind: NotificationKind): void {
  if (soundsFor(kind, prefs.get().noticeSound)) play(messageUrl);
}

/** One beat of an alarm: it sounds whatever the owner chose for other notices, they asked for it. */
export const alarmBeat = (): void => play(messageUrl);

/** Plays one of them once, as Config › Sounds lets the owner hear it. */
export function previewSound(which: "audioEnd" | "notice"): void {
  play(which === "audioEnd" ? audioEndUrl : messageUrl);
}
