import { useState } from "react";
import { SectionPage } from "../common/SectionPage.tsx";
import { DEFAULT_PID, projectEntries } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { ProjectMemory } from "../project/ProjectMemory.tsx";
import { usePanelSimple } from "../shell/panelMode.ts";
import "../styles/project.css";

/** Memory: what the agents remember of the owner and, picking a project, of it. */
export function MemoryScreen() {
  const t = useT();
  const projects = useData((s) => s.projects);
  const simple = usePanelSimple();
  const [picked, setPicked] = useState(DEFAULT_PID);
  const entries = projectEntries(projects);
  const project = entries.find((p) => p.id === picked) ?? entries[0];
  return (
    <SectionPage
      label={t("nav.memory")}
      title={t("nav.memory")}
      scopes={
        // A simple panel has no projects to pick from.
        simple || entries.length < 2
          ? undefined
          : {
              label: t("shared.project"),
              value: project?.id ?? DEFAULT_PID,
              onChange: setPicked,
              options: entries.map((p) => ({ id: p.id, label: p.name })),
            }
      }
    >
      {project && <ProjectMemory key={project.id} project={project} />}
    </SectionPage>
  );
}
