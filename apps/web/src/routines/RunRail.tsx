import type { Routine, RoutineRun } from "@apx/protocol";
import { dayLabel } from "../common/format.ts";
import { Timeline } from "../common/Timeline.tsx";
import { useT } from "../i18n/index.ts";
import { markText, outcomeMarks, toneOf } from "./runOutcome.ts";

export function RunRail({
  runs,
  action,
  active,
  onJump,
}: {
  runs: RoutineRun[];
  action: Routine["action"];
  active: number;
  onJump: (index: number) => void;
}) {
  const t = useT();
  if (runs.length < 2) return null;
  return (
    <Timeline
      items={runs}
      active={active}
      label={t("routineChat.timeline")}
      earlier={(n) => t("routineChat.earlierRuns", { n })}
      later={(n) => t("routineChat.laterRuns", { n })}
      onJump={onJump}
      describe={(run) => ({
        id: run.run_id,
        tone: toneOf(run, action),
        label: `${dayLabel(run.started_at)} · ${outcomeMarks(run, action)
          .map((m) => markText(m, t))
          .join(" · ")}`,
      })}
    />
  );
}
