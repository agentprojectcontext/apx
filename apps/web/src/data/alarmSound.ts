// The sounds an alarm can have on this device. Pure data, so node:test covers it (shell/sounds.ts plays them).

export const ALARM_SOUNDS = ["apx", "bell", "digital", "soft"] as const;
export type AlarmSound = (typeof ALARM_SOUNDS)[number];

export const alarmSoundOf = (v: unknown): AlarmSound => ALARM_SOUNDS.find((s) => s === v) ?? "apx";

/** One beat of each made here: [start in ms, length in ms, pitch in Hz]. "apx" is the notices' own recording. */
export const TONES: Record<
  Exclude<AlarmSound, "apx">,
  { wave: OscillatorType; notes: Array<[number, number, number]> }
> = {
  bell: {
    wave: "sine",
    notes: [
      [0, 900, 880],
      [0, 700, 1760],
      [450, 900, 660],
    ],
  },
  digital: {
    wave: "square",
    notes: [
      [0, 90, 1047],
      [160, 90, 1047],
      [320, 90, 1047],
      [480, 90, 1047],
    ],
  },
  soft: {
    wave: "triangle",
    notes: [
      [0, 500, 523],
      [300, 500, 659],
      [600, 700, 784],
    ],
  },
};
