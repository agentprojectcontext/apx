import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon, type IconName } from "../ui/Icon";
import { BottomSheet, Button, ListRow } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { confirmClose, failAlert, stopWaiting, type TaskActions } from "./TaskMenu";
import { agentKeeps } from "./taskLists";
import { type ActName, actsOf, weekMore } from "./taskStands";
import { ACT_KEY, stateOf } from "./taskWords";

const ICON: Record<ActName, IconName> = {
  reopen: "RotateCcw",
  accept: "Check",
  keepIdea: "Check",
  start: "Play",
  startNow: "Play",
  resume: "Play",
  stop: "Square",
  approve: "Check",
  notWaiting: "Hand",
  weekMore: "Clock",
  endNow: "Check",
  markDone: "Check",
  did: "Check",
  kept: "CircleCheck",
  missed: "CircleX",
  release: "Archive",
  drop: "Archive",
};

/** Does one of them. `onStart`: who does it is asked first (an idea, a proposal). */
function doAct(act: ActName, task: Task, actions: TaskActions, onStart: () => void): Promise<unknown> | undefined {
  const drop = (label: "tkDrop" | "tkRelease") =>
    confirmClose(task, { state: "dropped", label, icon: "Archive" }, () => {
      void actions.close(task, "dropped").catch(failAlert(task.title));
    });
  switch (act) {
    case "accept":
    case "keepIdea":
      return void onStart();
    case "start":
      return agentKeeps(task) ? actions.pause(task.id, false) : void onStart();
    case "startNow":
    case "resume":
      return actions.pause(task.id, false);
    case "stop":
      return actions.pause(task.id, true);
    case "notWaiting":
      return stopWaiting(actions, task);
    case "weekMore": {
      const active_until = weekMore(task.active_until ?? "");
      return active_until ? actions.update(task.id, { active_until }) : undefined;
    }
    case "endNow":
      return actions.update(task.id, { active_until: new Date().toISOString() });
    case "drop":
      return void drop("tkDrop");
    case "release":
      return void drop("tkRelease");
    case "missed":
      return actions.close(task, "missed");
    case "reopen":
      return actions.close(task, "open");
    default:
      return actions.close(task, "done");
  }
}

/** Everything that leaves a task in another state, as rows of a sheet. */
export function ActRows({
  task,
  actions,
  onStart,
  onClose,
}: {
  task: Task;
  actions: TaskActions;
  onStart: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  return actsOf(task).map(({ act }) => (
    <ListRow
      key={act}
      label={t(ACT_KEY[act])}
      leading={<Icon name={ICON[act]} size={18} color={act === "drop" ? theme.danger : theme.fgMuted} />}
      chevron={false}
      onPress={() => {
        onClose();
        void doAct(act, task, actions, onStart)?.catch(failAlert(task.title));
      }}
    />
  ));
}

/** How a task stands, with all that changes it one tap away, and beside it what it asks for now (DECISIONS.md#d-355). */
export function TaskStateBar({
  task,
  actions,
  onStart,
  onDone,
}: {
  task: Task;
  actions: TaskActions;
  onStart: () => void;
  onDone?: () => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { word, tone } = stateOf(task);
  const look = theme.tones[tone];
  const [main] = actsOf(task);
  const press = (act: ActName) => {
    const work = doAct(act, task, actions, onStart);
    if (!work) return;
    setBusy(true);
    work
      .then(onDone)
      .catch(failAlert(task.title))
      .finally(() => setBusy(false));
  };
  return (
    <View style={s.bar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("tkStateChange", { state: word })}
        hitSlop={6}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [s.state, { backgroundColor: look.bg }, pressed && { opacity: 0.85 }]}
      >
        <Text numberOfLines={1} style={[s.word, { color: look.fg }]}>
          {word}
        </Text>
        <Icon name="ChevronDown" size={14} color={look.fg} />
      </Pressable>
      {main ? (
        <Button
          label={t(ACT_KEY[main.act])}
          icon={ICON[main.act]}
          size="sm"
          variant={main.leads ? "primary" : "secondary"}
          busy={busy}
          onPress={() => press(main.act)}
        />
      ) : null}
      {open ? (
        <BottomSheet title={word} onClose={() => setOpen(false)}>
          <ActRows task={task} actions={actions} onStart={onStart} onClose={() => setOpen(false)} />
        </BottomSheet>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  bar: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  state: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  word: { flexShrink: 1, fontSize: 14, fontWeight: "600" },
}));
