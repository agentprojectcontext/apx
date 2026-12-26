import { useState } from "react";
import { dueWhen } from "../format";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { DateSheet } from "../ui/DateSheet";
import { flash } from "../ui/Flash";
import { Icon } from "../ui/Icon";
import { OptionSheet } from "../ui/OptionSheet";
import { useTheme } from "../ui/theme";
import { onlyKeeps } from "./StartSheet";
import { failAlert, type TaskActions } from "./TaskMenu";
import { momentOf, pickerValue } from "./when";

/**
 * A day for an entry of the owner's. An idea may be a reminder for them or work an agent starts then (`onStart`); an
 * errand or a commitment only has its date.
 */
export function ScheduleSheet({
  task,
  actions,
  onStart,
  onClose,
}: {
  task: Task;
  actions: Pick<TaskActions, "start" | "update">;
  onStart: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const idea = task.list === "ideas" || Boolean(task.proposed);
  const [asking, setAsking] = useState(idea && !onlyKeeps(task));
  const lead = (name: "Bell" | "Play") => <Icon name={name} size={18} color={theme.fgMuted} />;
  if (asking)
    return (
      <OptionSheet
        title={t("tkSchedule")}
        options={[
          { value: "remind", label: t("tkRemindMe"), sub: t("tkRemindMeSub"), leading: lead("Bell") },
          { value: "start", label: t("tkStartThatDay"), sub: t("tkStartThatDaySub"), leading: lead("Play") },
        ]}
        onPick={(how) => (how === "start" ? onStart() : setAsking(false))}
        onClose={onClose}
      />
    );
  const pick = (value: string | undefined) => {
    const at = value ? momentOf(value).toISOString() : undefined;
    const saved = !idea
      ? actions.update(task.id, { due_at: at ?? null })
      : !at
        ? undefined
        : task.proposed
          ? actions.start(task, { remind_at: at })
          : actions.update(task.id, { remind_at: at });
    void saved?.then(() => at && flash(t("tkReminds", { when: dueWhen(at) }), "Bell")).catch(failAlert(task.title));
  };
  return (
    <DateSheet
      title={t(idea ? "tkRemindMe" : "tkDue")}
      value={idea ? undefined : pickerValue(task.due_at)}
      onPick={pick}
      onClose={onClose}
    />
  );
}
