import "./agent-card.css";
import { Tooltip } from "@apx/ui";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { AgentFigure } from "./AgentFigure.tsx";

/** The one agent of a project, floating over its page with the hat it has on: a click opens its card. */
export function ProjectAgent({ id }: { id: string }) {
  const t = useT();
  const agent = useData((s) => s.agents[id]);
  const open = t("agent.openPanel", { name: agent?.name ?? "" });
  if (!agent) return null;
  return (
    <Tooltip content={open} side="left">
      {/* ui: the agent itself is the button; the kit has none without a surface. */}
      <button type="button" className="projagent" aria-label={open} onClick={() => go.agent(id)}>
        <AgentFigure agent={agent} size={64} animated />
      </button>
    </Tooltip>
  );
}
