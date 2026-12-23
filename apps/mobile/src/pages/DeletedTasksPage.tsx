import { useCallback, useEffect, useState } from "react";
import { ScrollView, Text } from "react-native";
import { listWhen } from "../format";
import type { DeletedTask, Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { failAlert } from "../tasks/TaskMenu";
import { Button, EmptyState, ListRow, Page, Spinner, TopBar, useType } from "../ui/kit";

/** The tasks deleted in the last 30 days, each with its way back. */
export function DeletedTasksPage({
  projects,
  back,
  load,
  restore,
}: {
  projects: Workspace["projects"];
  back: () => void;
  load: () => Promise<DeletedTask[]>;
  restore: (taskId: string) => Promise<Task>;
}) {
  const type = useType();
  const [tasks, setTasks] = useState<DeletedTask[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
  const read = useCallback(() => {
    setError("");
    load().then(setTasks, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);
  useEffect(read, [read]);
  const bringBack = async (task: DeletedTask) => {
    setBusy(task.id);
    try {
      await restore(task.id);
      setTasks((list) => list?.filter((item) => item.id !== task.id));
    } catch (e) {
      failAlert(task.title)(e);
    } finally {
      setBusy(undefined);
    }
  };
  const under = (task: DeletedTask) =>
    [
      projects.find((item) => item.id === task.project_id)?.name,
      t("tkDeletedWhen", { when: listWhen(task.deleted_at) }),
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Page>
      <TopBar title={t("tkDeleted")} back={back} />
      <ScrollView contentContainerStyle={{ padding: 4, paddingTop: 16, paddingBottom: 32, gap: 8 }}>
        {tasks?.length ? <Text style={[type.muted, { paddingHorizontal: 14 }]}>{t("tkDeletedWhat")}</Text> : null}
        {error ? (
          <EmptyState title={t("couldNotOpen")} body={error} icon="TriangleAlert">
            <Button label={t("connRetry")} icon="RefreshCw" size="sm" onPress={read} />
          </EmptyState>
        ) : !tasks ? (
          <Spinner />
        ) : tasks.length ? (
          tasks.map((task) => (
            <ListRow
              key={task.id}
              label={task.title}
              sub={under(task)}
              wrap
              trailing={
                <Button
                  label={t("tkRestore")}
                  size="sm"
                  variant="secondary"
                  busy={busy === task.id}
                  disabled={Boolean(busy)}
                  accessibilityLabel={t("tkRestoreOne", { title: task.title })}
                  onPress={() => void bringBack(task)}
                />
              }
            />
          ))
        ) : (
          <EmptyState title={t("tkDeletedNone")} icon="Trash2" />
        )}
      </ScrollView>
    </Page>
  );
}
