// The panel's own sounds (this device only): a chime when an audio ends, a sound when a notice arrives; each can be
// muted in Config › Sounds. Loaded with the first one played (data/ would put it in the panel's first script).
import type { NotificationKind } from "@apx/protocol";
import audioEndUrl from "../assets/sounds/audio-end.mp3";
import messageUrl from "../assets/sounds/message.mp3";
import { TONES } from "../data/alarmSound.ts";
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

/** For one the owner asked to be told: it sounds whatever they chose for other notices. */
export const noticeAsked = (): void => play(messageUrl);

let speaker: AudioContext | undefined;

/** One beat of an alarm, with the sound the owner chose. */
export function alarmBeat(): void {
  const sound = prefs.get().alarmSound;
  if (sound === "apx") {
    play(messageUrl);
    return;
  }
  speaker ??= new AudioContext();
  void speaker.resume().catch(() => {});
  const { wave, notes } = TONES[sound];
  for (const [at, length, pitch] of notes) {
    const from = speaker.currentTime + at / 1000;
    const to = from + length / 1000;
    const tone = speaker.createOscillator();
    const volume = speaker.createGain();
    tone.type = wave;
    tone.frequency.value = pitch;
    // A square wave is far louder to the ear than the others at the same level.
    volume.gain.setValueAtTime(wave === "square" ? 0.08 : 0.3, from);
    volume.gain.exponentialRampToValueAtTime(0.001, to);
    tone.connect(volume).connect(speaker.destination);
    tone.start(from);
    tone.stop(to);
  }
}

/** Plays one of them once, as Config › Sounds lets the owner hear it. */
export function previewSound(which: "audioEnd" | "notice" | "alarm"): void {
  if (which === "alarm") alarmBeat();
  else play(which === "audioEnd" ? audioEndUrl : messageUrl);
}
