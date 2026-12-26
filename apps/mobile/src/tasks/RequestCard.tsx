import { useState } from "react";
import { Text, View } from "react-native";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Button, Card, useType } from "../ui/kit";
import { makeStyles } from "../ui/theme";
import { personChat } from "./requests";
import { StartSheet } from "./StartSheet";
import type { TaskActions } from "./TaskMenu";

/** What a person asked and nobody took up: give it to an agent, or write to them. */
export function RequestCard({
  task,
  data,
  start,
  openThread,
}: {
  task: Task;
  data: Workspace;
  start: TaskActions["start"];
  openThread: (id: string) => void;
}) {
  const type = useType();
  const s = useStyles();
  const [starting, setStarting] = useState(false);
  const chat = personChat(data.threads, task.person_id);
  const name = task.person_name ?? "";
  return (
    <Card style={s.card}>
      <Text style={type.rowTitle}>{t("tkRequestHead", { name })}</Text>
      <Text style={type.body}>{t("tkRequestBody")}</Text>
      <View style={s.acts}>
        <Button label={t("tkConvert")} icon="Play" size="sm" onPress={() => setStarting(true)} />
        {chat ? (
          <Button
            label={t("tkWriteTo", { name })}
            icon="MessageCircle"
            size="sm"
            variant="secondary"
            onPress={() => openThread(chat.id)}
          />
        ) : null}
      </View>
      {starting ? <StartSheet task={task} data={data} start={start} onClose={() => setStarting(false)} /> : null}
    </Card>
  );
}

const useStyles = makeStyles(() => ({
  card: { gap: 8 },
  acts: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 2 },
}));
