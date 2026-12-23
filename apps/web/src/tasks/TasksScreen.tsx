import "../styles/screens.css";
import { SectionPage } from "../common/SectionPage.tsx";
import { useT } from "../i18n/index.ts";
import { DeletedTasksButton } from "./DeletedTasks.tsx";
import { TasksList } from "./TasksList.tsx";

/** What agents are on and what the owner has pending, across every project. */
export function TasksScreen() {
  const t = useT();
  return (
    <SectionPage
      className="page--tasks"
      bodyClassName="page"
      label={t("nav.tasks")}
      title={t("nav.tasks")}
      lead={t("tasks.globalLead")}
      action={<DeletedTasksButton />}
    >
      <TasksList />
    </SectionPage>
  );
}
