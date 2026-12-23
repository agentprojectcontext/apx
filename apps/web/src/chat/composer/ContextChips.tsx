import "./ContextChips.css";
import { IconButton, Icons, Tooltip } from "@apx/ui";
import type { ReactNode } from "react";
import { useTasks } from "../../data/tasks.ts";
import { useT } from "../../i18n/index.ts";
import { TaskTile } from "../../tasks/TaskTile.tsx";
import type { ContextRef } from "./contextRefs.ts";

const ICON: Record<ContextRef["kind"], ReactNode> = {
  project: <Icons.Folder size={12} />,
  chat: <Icons.MessageCircle size={12} />,
  task: <Icons.ListChecks size={12} />,
  file: <Icons.FileText size={12} />,
  widget: <Icons.LayoutGrid size={12} />,
};

/** The task the message is about, by its own look. */
function AboutIcon({ id }: { id: string }) {
  const task = useTasks((s) => s.tasks[id]);
  return task ? <TaskTile task={task} size={24} /> : <Icons.ListChecks size={14} />;
}

/** What was added as context to the next message, each with a way to take it out. */
export function ContextChips({ refs, onRemove }: { refs: readonly ContextRef[]; onRemove: (r: ContextRef) => void }) {
  const t = useT();
  return (
    <ul className="ctxrefs" aria-label={t("composer.context")}>
      {refs.map((r) => (
        <Tooltip key={`${r.kind}:${r.id}`} content={r.kind === "file" ? r.id : r.label}>
          <li className={r.about ? "ctxrefs__chip is-about" : "ctxrefs__chip"}>
            <span className="ctxrefs__icon">{r.about ? <AboutIcon id={r.id} /> : ICON[r.kind]}</span>
            <span className="ctxrefs__label">{r.label}</span>
            <IconButton
              size="sm"
              className="ctxrefs__remove"
              label={t("composer.removeContext", { name: r.label })}
              icon={<Icons.X size={12} />}
              onClick={() => onRemove(r)}
            />
          </li>
        </Tooltip>
      ))}
    </ul>
  );
}
