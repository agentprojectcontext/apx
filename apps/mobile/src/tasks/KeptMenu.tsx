import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon, type IconName } from "../ui/Icon";
import { BottomSheet, ListRow } from "../ui/kit";
import { useTheme } from "../ui/theme";
import { confirmDelete, failAlert, stopWaiting, type TaskActions } from "./TaskMenu";
import { activeNow, weekMore } from "./taskWords";

/** All that is done to a task by hand: see its work, stop it or let it go on, and delete it. The rest is asked for. */
export function KeptMenu({
  task,
  actions,
  onClose,
  onOpen,
  onWork,
  onDeleted,
}: {
  task: Task;
  actions: TaskActions;
  onClose: () => void;
  onOpen?: () => void;
  onWork?: () => void;
  onDeleted?: () => void;
}) {
  const theme = useTheme();
  const item = (label: string, icon: IconName, onPress: () => void, danger = false) => (
    <ListRow
      label={label}
      leading={<Icon name={icon} size={18} color={danger ? theme.danger : theme.fgMuted} />}
      chevron={false}
      onPress={() => {
        onClose();
        onPress();
      }}
    />
  );
  const until = activeNow(task) ? task.active_until : undefined;
  const more = until && weekMore(until);
  const endOn = (active_until: string) => void actions.update(task.id, { active_until }).catch(failAlert(task.title));
  const stopped = Boolean(task.paused_at);
  return (
    <BottomSheet title={task.title} onClose={onClose}>
      {onOpen ? item(t("tkOpen"), "FileText", onOpen) : null}
      {onWork ? item(t("tkSeeWork"), "Eye", onWork) : null}
      {task.state === "open" && task.awaits_owner && !task.proposed
        ? item(t("tkNotWaiting"), "Check", () => void stopWaiting(actions, task).catch(failAlert(task.title)))
        : null}
      {task.state === "open"
        ? item(t(stopped ? "tkGoOn" : "tkStop"), stopped ? "Play" : "Square", () => {
            void actions.pause(task.id, !stopped).catch(failAlert(task.title));
          })
        : null}
      {more ? item(t("tkWeekMore"), "Clock", () => endOn(more)) : null}
      {until ? item(t("tkEndNow"), "Check", () => endOn(new Date().toISOString())) : null}
      {item(
        t("tkDelete"),
        "Trash2",
        () =>
          confirmDelete(task, () => {
            void actions
              .remove(task.id)
              .then(() => onDeleted?.())
              .catch(failAlert(task.title));
          }),
        true,
      )}
    </BottomSheet>
  );
}
