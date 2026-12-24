import "../styles/team.css";
import "./agents.css";
import type { Agent } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { ChannelIcon, PickRow, ProjectTile } from "@apx/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { AgentFigure } from "../agent/AgentFigure.tsx";
import { agentRole, hatNow } from "../agent/who.ts";
import { SectionPage } from "../common/SectionPage.tsx";
import { ZoomCanvas } from "../common/ZoomCanvas.tsx";
import { loadChannels, useChannels } from "../data/channels.ts";
import { projectEntries, projectInitial, projectTone } from "../data/identity.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { go, useNav } from "../shell/nav.ts";
import { MAP, type Placed, placeAgents, tiedTo } from "./agentsMap.ts";

const PAD = 28;

/** Every agent at once and what each is tied to: its project on one side, the accounts it answers on the other. */
export function AgentsScreen() {
  const t = useT();
  const byId = useData((s) => s.agents);
  const list = useData((s) => s.projects);
  const channels = useChannels((s) => s.channels);
  const open = useNav((s) => s.card?.agent);
  const [hover, setHover] = useState<string>();
  useEffect(() => {
    void loadChannels();
  }, []);

  const projects = useMemo(() => projectEntries(list), [list]);
  const agents = useMemo(() => Object.values(byId).sort((a, b) => a.name.localeCompare(b.name)), [byId]);
  const map = useMemo(
    () =>
      placeAgents(
        agents.map((a) => ({ id: a.id, kind: agentRole(a, channels), project: a.project_id })),
        projects.map((p) => p.id),
        channels.map((c) => ({ id: c.id, agent: c.contacts_agent_id ?? c.agent_id })),
      ),
    [agents, projects, channels],
  );
  const chosen = open === "super" ? agents.find((a) => a.kind === "secretary")?.id : open;
  const at = new Map([...map.projects, ...map.agents, ...map.channels].map((n) => [n.id, n]));
  // One that went away while hovered must not keep the rest dimmed.
  const lead = hover && at.has(hover) ? hover : chosen && at.has(chosen) ? chosen : undefined;
  const lit = lead ? tiedTo(map.ties, lead) : undefined;

  const curve = (from: string, to: string) => {
    const a = at.get(from);
    const b = at.get(to);
    if (!a || !b) return undefined;
    const [x1, y1, x2, y2] = [a.x + a.w, a.y + a.h / 2, b.x, b.y + b.h / 2];
    const mid = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
  };
  const node = (
    n: Placed,
    kind: "project" | "agent" | "channel",
    label: string,
    onClick: () => void,
    body: ReactNode,
  ) => (
    // ui: a node of the map; the kit's cards are not placed on a canvas.
    <button
      key={n.id}
      type="button"
      className={`agentsmap__node is-${kind}${lit?.has(n.id) ? " is-lit" : ""}${lit && !lit.has(n.id) ? " is-dim" : ""}`}
      style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
      aria-label={label}
      aria-current={n.id === chosen || undefined}
      onClick={onClick}
      onMouseEnter={() => setHover(n.id)}
      onMouseLeave={() => setHover(undefined)}
      onFocus={() => setHover(n.id)}
      onBlur={() => setHover(undefined)}
    >
      {body}
    </button>
  );

  return (
    <SectionPage
      title={t("nav.agents")}
      label={t("nav.agents")}
      lead={t("agents.lead")}
      action={{ label: t("agents.new"), hint: t("agents.newHint"), onClick: () => go.newChannel() }}
      bodyClassName="agentsmap"
    >
      <div className="agentsmap__map">
        <ZoomCanvas width={MAP.width + PAD * 2} height={map.height + PAD * 2}>
          <div className="agentsmap__stage" style={{ left: PAD, top: PAD / 2 }}>
            <svg className="teamcanvas__edges" width={MAP.width} height={map.height} aria-hidden="true">
              {map.ties.map((tie) => {
                const on = lead && (tie.from === lead || tie.to === lead);
                return (
                  <path
                    key={`${tie.from}>${tie.to}`}
                    d={curve(tie.from, tie.to)}
                    className={`agentsmap__tie${on ? " is-lit" : lead ? " is-dim" : ""}`}
                  />
                );
              })}
            </svg>
            {(["project", "agent", "channel"] as const).map((k) => (
              <span key={k} className="agentsmap__col" style={{ left: MAP[k].x }}>
                {t(k === "project" ? "nav.projects" : k === "agent" ? "nav.agents" : "nav.channels")}
              </span>
            ))}
            {map.projects.map((n) => {
              const p = projects.find((x) => x.id === n.id);
              if (!p) return null;
              return node(
                n,
                "project",
                t("agents.openProject", { name: p.name }),
                () => go.project(p.id, "overview"),
                <>
                  <ProjectTile initial={projectInitial(p.name)} tone={projectTone(p.id)} size={28} />
                  <strong>{p.name}</strong>
                </>,
              );
            })}
            {map.agents.map((n) => {
              const a = byId[n.id];
              if (!a) return null;
              return node(
                n,
                "agent",
                t("agent.openPanel", { name: a.name }),
                () => go.agent(a.id),
                <>
                  <AgentFigure agent={a} size={68} />
                  <span className="agentsmap__words">
                    <strong>{a.name}</strong>
                    <small>
                      <Under agent={a} />
                    </small>
                  </span>
                </>,
              );
            })}
            {map.channels.map((n) => {
              const c = channels.find((x) => x.id === n.id);
              if (!c) return null;
              return node(
                n,
                "channel",
                t("agents.openChannel", { name: c.label }),
                () => go.channel(c.id),
                <>
                  <ChannelIcon channel={c.type} size={26} />
                  <strong>{c.label}</strong>
                </>,
              );
            })}
          </div>
        </ZoomCanvas>
      </div>
      <div className="agentsmap__list">
        {map.agents.map((n) => {
          const a = byId[n.id];
          if (!a) return null;
          const ties = [
            projects.find((p) => p.id === a.project_id)?.name,
            ...channels.filter((c) => (c.contacts_agent_id ?? c.agent_id) === a.id).map((c) => c.label),
          ].filter(Boolean);
          return (
            <PickRow
              key={a.id}
              leading={<AgentFigure agent={a} size={44} />}
              title={a.name}
              description={
                <>
                  <Under agent={a} />
                  {ties.length > 0 && <span className="agentsmap__ties">{ties.join(" · ")}</span>}
                </>
              }
              selected={a.id === chosen}
              onClick={() => go.agent(a.id)}
            />
          );
        })}
      </div>
    </SectionPage>
  );
}

/** Under its name: that it is everywhere, that it serves people, or the hat it has on. */
function Under({ agent }: { agent: Agent }) {
  const t = useT();
  const role = useChannels((s) => agentRole(agent, s.channels));
  const one = useData((s) => s.projects.find((p) => p.id === agent.project_id)?.hats === agent.id);
  const hat = useData((s) => s.former[hatNow(agent.id, s.threads) ?? ""]);
  if (role === "super" || role === "channel") return t(`card.${role}`);
  if (hat) return t("agents.wearing", { hat: hatName(hat) });
  if (one) return t("agents.noHat");
  return agent.role || t(role === "free" ? "card.free" : "agents.noHat");
}
