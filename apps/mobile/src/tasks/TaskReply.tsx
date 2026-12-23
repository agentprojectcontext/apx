import { useState } from "react";
import { TextInput, View } from "react-native";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { draftKeys } from "../protocol";
import { RoundButton } from "../ui/kit/TopBar";
import { makeStyles, useTheme } from "../ui/theme";
import { failAlert, type TaskActions } from "./TaskMenu";

/** The owner writes about the task to their super-agent: it goes to Home, where the answer comes. */
export function TaskReply({
  task,
  data,
  say,
  sent,
}: {
  task: Task;
  data: Workspace;
  say: TaskActions["say"];
  sent: () => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // Sending again what a failed send left in the box reuses its key: a message the core did save is not saved twice.
  const [keys] = useState(draftKeys);
  const name = data.agents.find((agent) => agent.kind === "secretary")?.name ?? "APX";
  const label = t("tkReply", { name });
  const submit = async () => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    const draft = `${task.id}\u0000${said}`;
    const key = keys.take(draft);
    try {
      await say(task.id, said, key);
      setText("");
      sent();
    } catch (error) {
      keys.giveBack(draft, key);
      failAlert(task.title)(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={s.bar}>
      <TextInput
        value={text}
        onChangeText={(next) => {
          keys.edited();
          setText(next);
        }}
        placeholder={label}
        placeholderTextColor={theme.fgSubtle}
        accessibilityLabel={label}
        multiline
        maxLength={20_000}
        style={s.input}
      />
      {text.trim() ? <RoundButton icon="ArrowUp" label={t("send")} strong onPress={() => void submit()} /> : null}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  bar: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 22,
    backgroundColor: theme.fill,
    color: theme.fg,
    fontSize: 15,
  },
}));
