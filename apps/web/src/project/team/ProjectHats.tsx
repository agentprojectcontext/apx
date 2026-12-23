import { Button } from "@apx/ui";
import { useState } from "react";
import type { ProjectEntry } from "../../data/identity.ts";
import { useT } from "../../i18n/index.ts";
import { ProjectHatsDialog } from "./ProjectHatsDialog.tsx";
import "../../styles/project-hats.css";

/** The way to one agent with hats, in a project that still has a team. */
export function ProjectHats({ project, team }: { project: ProjectEntry; team: number }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  if (project.isDefault || team < 2) return null;
  return (
    <section className="hats" aria-label={t("team.hats.title")}>
      <div className="hats__head">
        <div>
          <h3>{t("team.hats.title")}</h3>
          <p>{t("team.hats.offNote")}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
          {t("team.hats.review")}
        </Button>
      </div>
      {asking && <ProjectHatsDialog project={project} onClose={() => setAsking(false)} />}
    </section>
  );
}
