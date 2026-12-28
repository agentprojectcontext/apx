import { useState } from "react";
import { Alert } from "react-native";
import type { TakeRefusal } from "../hooks/taskChat";
import type { Task, Thread, Workspace } from "../hooks/useWorkspace";
import { type Key, t } from "../i18n";
import { Icon } from "../ui/Icon";
import { BottomSheet, ListRow } from "../ui/kit";
import { useTheme } from "../ui/theme";
import { confirmDelete, failAlert, type TaskActions } from "./TaskMenu";
import { ActRows } from "./TaskState";
import { WorkSheet } from "./TaskWork";

const REFUSED: Record<TakeRefusal, Key> = {
  busy: "tkTakeBusy",
  agent_inactive: "tkTakeAgentInactive",
  project_moving: "tkTakeProjectMoving",
  no_work: "tkTakeNoWork",
  other: "tkTakeFailed",
};

/** The last thing on both menus. */
function DeleteRow({
  task,
  actions,
  onClose,
  onDeleted,
}: {
  task: Task;
  actions: TaskActions;
  onClose: () => void;
  onDeleted?: (() => void) | undefined;
}) {
  const theme = useTheme();
  return (
    <ListRow
      label={t("tkDelete")}
      leading={<Icon name="Trash2" size={18} color={theme.danger} />}
      chevron={false}
      onPress={() => {
        onClose();
        confirmDelete(task, () => {
          void actions
            .remove(task.id)
            .then(() => onDeleted?.())
            .catch(failAlert(task.title));
        });
      }}
    />
  );
}

/** What a long press on its row offers: open it, change how it stands, delete it. */
export function TaskRowMenu({
  task,
  actions,
  onOpen,
  onStart,
  onClose,
}: {
  task: Task;
  actions: TaskActions;
  onOpen: () => void;
  onStart: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  return (
    <BottomSheet title={task.title} onClose={onClose}>
      <ListRow
        label={t("tkOpen")}
        leading={<Icon name="FileText" size={18} color={theme.fgMuted} />}
        chevron={false}
        onPress={() => {
          onClose();
          onOpen();
        }}
      />
      <ActRows task={task} actions={actions} onStart={onStart} onClose={onClose} />
      <DeleteRow task={task} actions={actions} onClose={onClose} />
    </BottomSheet>
  );
}

/** The "…" of a task's page: its other chats, going on in a loose one, and deleting it. How it stands has its button. */
export function TaskMore({
  task,
  data,
  actions,
  chats,
  openThread,
  onClose,
  onDeleted,
}: {
  task: Task;
  data: Workspace;
  actions: TaskActions;
  /** The ones its agents worked it in. */
  chats: Thread[];
  openThread: (id: string) => void;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const theme = useTheme();
  const [listing, setListing] = useState(false);
  if (listing)
    return (
      <WorkSheet
        task={task}
        data={data}
        sessions={chats}
        load={actions.detail}
        openThread={openThread}
        onClose={onClose}
      />
    );
  const loose = async () => {
    onClose();
    const made = await actions.toChat(task.id);
    if (made.ok) openThread(made.thread.id);
    else Alert.alert(task.title, t(REFUSED[made.reason]));
  };
  return (
    <BottomSheet title={task.title} onClose={onClose}>
      {chats.length > 1 ? (
        <ListRow
          label={t("tkItsChats", { n: chats.length })}
          leading={<Icon name="Users" size={18} color={theme.fgMuted} />}
          onPress={() => setListing(true)}
        />
      ) : null}
      {chats.length ? (
        <ListRow
          label={t("tkTake")}
          sub={t(task.state === "open" && !task.paused_at ? "tkTakeGoesHint" : "tkTakeStillHint")}
          leading={<Icon name="MessageCircle" size={18} color={theme.fgMuted} />}
          chevron={false}
          onPress={() => void loose()}
        />
      ) : null}
      <DeleteRow task={task} actions={actions} onClose={onClose} onDeleted={onDeleted} />
    </BottomSheet>
  );
}
