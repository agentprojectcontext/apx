import type { Result } from "@apx/protocol";
import { Button, Dialog, EmptyState, Icons, Skeleton } from "@apx/ui";
import { useEffect, useState } from "react";
import { shortWhen } from "../common/format.ts";
import { projectName } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { deletedTasks, restoreTask } from "../data/tasks.ts";
import { useT } from "../i18n/index.ts";

/** Opens the tasks deleted lately, each with its way back, also once the "Undo" of its deletion is gone. */
export function DeletedTasksButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" leadingIcon={<Icons.Trash2 size={14} />} onClick={() => setOpen(true)}>
        {t("tasks.trash")}
      </Button>
      {open && <DeletedTasks onClose={() => setOpen(false)} />}
    </>
  );
}

function DeletedTasks({ onClose }: { onClose: () => void }) {
  const t = useT();
  const projects = useData((s) => s.projects);
  const [tasks, setTasks] = useState<Result<"tasks.deleted">["tasks"]>();
  const [busy, setBusy] = useState<string>();
  useEffect(() => {
    let current = true;
    void deletedTasks().then((list) => (current ? (list ? setTasks(list) : onClose()) : undefined));
    return () => {
      current = false;
    };
  }, [onClose]);
  const restore = async (id: string) => {
    setBusy(id);
    if (await restoreTask(id)) setTasks((list) => list?.filter((x) => x.id !== id));
    setBusy(undefined);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("tasks.trash.title")}
      description={t("tasks.trash.what")}
      closeLabel={t("common.close")}
    >
      {!tasks ? (
        <Skeleton shape="block" height={96} />
      ) : tasks.length ? (
        <ul className="tasktrash" aria-label={t("tasks.trash.title")}>
          {tasks.map((task) => (
            <li key={task.id} className="tasktrash__row">
              <span className="tasktrash__text">
                <span className="tasktrash__name">{task.title}</span>
                <span className="tasktrash__meta">
                  {[
                    task.project_id && projectName(projects, task.project_id),
                    t("tasks.trash.when", { when: shortWhen(task.deleted_at) }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <Button
                variant="secondary"
                size="sm"
                loading={busy === task.id}
                disabled={Boolean(busy)}
                aria-label={t("tasks.trash.restoreOne", { title: task.title })}
                onClick={() => void restore(task.id)}
              >
                {t("tasks.trash.restore")}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Icons.Trash2 />} title={t("tasks.trash.none")} />
      )}
    </Dialog>
  );
}
