import { useT } from "../../i18n/index.ts";

/** The signal stays on the stop button. Keep elapsed time available without taking up any writing space. */
export function MicWave({ level, seconds }: { level: number; seconds: number }) {
  const t = useT();
  return (
    <>
      <span className="apx-sr-only" role="status">
        {t("composer.recording")}
      </span>
      <time className="apx-sr-only composer__time">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </time>
      <span className="composer__signal" aria-hidden="true" style={{ opacity: level }} />
    </>
  );
}
