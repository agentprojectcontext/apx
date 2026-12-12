import { Text, View } from "react-native";
import type { TaskDetail } from "../hooks/useTaskDetail";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Button, Card, Spinner, useType } from "../ui/kit";
import { Markdown } from "../ui/Markdown";

export function TaskSessionSummary({
  task,
  detail,
  openThread,
}: {
  task: Task;
  detail?: TaskDetail;
  openThread: (id: string, message?: string) => void;
}) {
  const type = useType();
  if (!detail) return <Spinner size={18} />;
  const session = detail.primary_session;
  const result = detail.result;
  return (
    <View>
      {task.state !== "open" && (
        <Card>
          <Text style={type.meta}>{t("tkResult")}</Text>
          {result ? <Markdown text={result.text} /> : <Text style={type.muted}>{t("tkResultEmpty")}</Text>}
          {result?.thread_id && result.thread_id !== session?.id && (
            <Button
              label={t("tkResultSession")}
              size="sm"
              variant="secondary"
              onPress={() => result.thread_id && openThread(result.thread_id, result.message_id)}
            />
          )}
        </Card>
      )}
      {session ? (
        <Button label={t("tkMainSession")} icon="MessageCircle" onPress={() => openThread(session.id)} />
      ) : (
        <Text style={type.muted}>
          {t(task.state !== "open" ? "tkNoSession" : task.assignee ? "tkWorkNotYet" : "tkWorkNone")}
        </Text>
      )}
    </View>
  );
}
