import { useState } from "react";
import { Alert, TextInput } from "react-native";
import { placeForm, placeFromForm } from "../car/model";
import type { NewTask, Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { ErrandPlaceFields } from "../tasks/ErrandPlaceFields";
import { applyPatch, type TaskPatch, type TaskValues } from "../tasks/fields";
import { TaskFields } from "../tasks/TaskFields";
import { momentOf } from "../tasks/when";
import { Button, Card, Page, Screen, TopBar } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

/** A task the owner writes on the phone: title, description and the same rows as a task's page. */
export function NewTaskPage({
  data,
  back,
  create,
  created,
  kind = "task",
  idea = false,
}: {
  data: Workspace;
  back: () => void;
  create: (task: NewTask) => Promise<Task>;
  /** The new task, to show its page. */
  created: (task: Task) => void;
  /** The type it starts as: the one of the list it is added from. */
  kind?: Task["kind"];
  /** An idea is a title and a line: the rest comes when it starts. */
  idea?: boolean;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [values, setValues] = useState<TaskValues>({
    status: data.columns[0]?.id ?? "backlog",
    kind,
    priority: "normal",
  });
  const [place, setPlace] = useState(() => placeForm(undefined));
  const [busy, setBusy] = useState(false);
  const change = (patch: TaskPatch) => setValues((v) => applyPatch(v, patch));
  const submit = () => {
    const name = title.trim();
    if (!name) return;
    setBusy(true);
    const errandPlace = values.kind === "errand" ? placeFromForm(place) : null;
    create({
      title: name,
      description: description.trim() || undefined,
      status: values.status,
      kind: values.kind,
      priority: values.priority,
      project: values.project,
      assignee: values.assignee,
      due_at: values.due ? momentOf(values.due).toISOString() : undefined,
      ...(errandPlace ? { place: errandPlace } : {}),
    })
      .then(created)
      .catch((error) => {
        setBusy(false);
        Alert.alert(t("tkNew"), error instanceof Error ? error.message : String(error));
      });
  };
  return (
    <Page>
      <TopBar
        title={t(idea ? "tkNewIdea" : "tkNew")}
        back={back}
        right={<Button label={t("tkCreate")} size="sm" busy={busy} disabled={!title.trim()} onPress={submit} />}
      />
      <Screen>
        <Card style={s.textCard}>
          <TextInput
            autoFocus
            value={title}
            onChangeText={setTitle}
            placeholder={t(idea ? "tkIdeaHint" : "tkTitleHint")}
            placeholderTextColor={theme.fgSubtle}
            accessibilityLabel={t("tkTitle")}
            maxLength={200}
            multiline
            submitBehavior="blurAndSubmit"
            style={s.title}
          />
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder={t(idea ? "tkIdeaLine" : "tkDescriptionHint")}
            placeholderTextColor={theme.fgSubtle}
            accessibilityLabel={t("tkDescription")}
            maxLength={10_000}
            multiline
            style={s.description}
          />
        </Card>
        {idea ? null : <TaskFields data={data} value={values} onChange={change} />}
        {values.kind === "errand" ? <ErrandPlaceFields value={place} onChange={setPlace} /> : null}
      </Screen>
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  textCard: { gap: 6, paddingVertical: 10 },
  title: { color: theme.fg, fontSize: 18, fontWeight: "600", paddingVertical: 4 },
  description: { color: theme.fg, fontSize: 14, minHeight: 60, textAlignVertical: "top", paddingVertical: 4 },
}));
