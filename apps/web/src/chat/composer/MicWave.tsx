import { useT } from "../../i18n/index.ts";

/** While dictating, beside the buttons: for how long, and what the mic hears as small bars, the newest at the end. */
export function MicWave({ levels, seconds }: { levels: number[]; seconds: number }) {
  const t = useT();
  return (
    <span className="composer__heard">
      <span className="apx-sr-only" role="status">
        {t("composer.recording")}
      </span>
      <time className="composer__time">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </time>
      <span className="composer__wave" aria-hidden="true">
        {levels.map((level, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed slots in a rolling signal meter.
          <span key={i} style={{ transform: `scaleY(${0.15 + level * 0.85})` }} />
        ))}
      </span>
    </span>
  );
}
