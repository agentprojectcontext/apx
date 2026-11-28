import type { Part } from "@apx/protocol";
import { Suspense } from "react";
import { useT } from "../../i18n/index.ts";
import { AudioPlayer as Player } from "../../lazy.ts";
import { RemovedFile } from "./FilePart.tsx";

/** The voice-note player, loaded with the first one on screen rather than with the panel. */
export function AudioPart({ part }: { part: Extract<Part, { type: "audio" }> }) {
  const t = useT();
  if (part.removed_at) return <RemovedFile name={t("composer.voiceNote")} />;
  return (
    <Suspense fallback={null}>
      <Player part={part} />
    </Suspense>
  );
}
