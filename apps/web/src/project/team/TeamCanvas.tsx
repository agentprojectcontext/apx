import type { Agent } from "@apx/protocol";
import { AgentNode, type AgentNodeStat, ContextMenu, type MenuEntry } from "@apx/ui";
import { useMemo, useState } from "react";
import { ZoomCanvas } from "../../common/ZoomCanvas.tsx";
import { blobOf } from "../../data/identity.ts";
import { useT } from "../../i18n/index.ts";
import { branchOf, layoutTeam, NODE } from "./teamLayout.ts";

export type NodeInfo = {
  status: "idle" | "running" | "waiting";
  stats: AgentNodeStat[];
  engine: string;
  engineLabel: string;
  lead?: string;
  /** Fallback copy for the super-agent when it has no description of its own. */
  superDesc?: string;
};

/** A few tones that read in both modes; an area keeps its tone wherever it appears. */
const TONES = 6;
const toneOf = (area: string | undefined) =>
  area ? [...area].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES : -1;

/**
 * The team as an org chart: cards on a dotted canvas, soft curves from each parent to its children, a pill per area
 * on the elbow, and a dot that travels down a curve while one agent is asking another for something.
 */
export function TeamCanvas({
  agents,
  leadId,
  info,
  live,
  selected,
  onOpen,
  onChat,
  menu,
  areaName = (slug) => slug,
}: {
  agents: Agent[];
  leadId: string | undefined;
  info: (a: Agent) => NodeInfo;
  /** "from>to" agent id pairs with a delegation in flight. */
  live: Set<string>;
  selected: string | undefined;
  onOpen(a: Agent): void;
  onChat(a: Agent): void;
  /** A card's right-click menu. */
  menu(a: Agent): MenuEntry[];
  /** An area's name for its pill (the project's areas), its slug when it has none. */
  areaName?: (slug: string) => string;
}) {
  const t = useT();
  const layout = useMemo(() => layoutTeam(agents, leadId), [agents, leadId]);
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const [hover, setHover] = useState<string>();
  // A card that went away while hovered (agent removed, a dialog took the pointer) must not keep the rest dimmed.
  const hovered = hover && layout.nodes.some((n) => n.id === hover) ? hover : undefined;
  const lit = hovered ? branchOf(layout, hovered) : undefined;
  const pad = 32;
  const W = layout.width + pad * 2;
  const H = layout.height + pad * 2;

  const at = new Map(layout.nodes.map((n) => [n.id, n]));
  const curve = (from: string, to: string) => {
    const a = at.get(from);
    const b = at.get(to);
    if (!a || !b) return undefined;
    const x1 = pad + a.x + NODE.w / 2;
    const y1 = pad + a.y + (b.y > a.y ? NODE.h : 0);
    const x2 = pad + b.x + NODE.w / 2;
    const y2 = pad + b.y + (b.y > a.y ? 0 : NODE.h);
    const mid = (y1 + y2) / 2;
    return `M ${x1} ${y1} C ${x1} ${mid} ${x2} ${mid} ${x2} ${y2}`;
  };
  // Delegations that do not follow a parent→child curve (upwards, sideways, skipping a level) get a curve of their own.
  const tree = new Set(layout.edges.map((e) => `${e.from}>${e.to}`));
  const extra = [...live].filter((k) => !tree.has(k)).map((k) => k.split(">") as [string, string]);

  return (
    <ZoomCanvas width={W} height={H}>
      <svg className="teamcanvas__edges" width={W} height={H} aria-hidden="true">
        {layout.edges.map((e) => {
          const d = curve(e.from, e.to);
          if (!d) return null;
          const on = live.has(`${e.from}>${e.to}`);
          const dim = lit && !(lit.has(e.from) && lit.has(e.to));
          const cls = [
            "teamcanvas__edge",
            `tone-${toneOf(e.area)}`,
            on && "is-live",
            lit && !dim && "is-lit",
            dim && "is-dim",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <g key={`${e.from}>${e.to}`} className={cls}>
              <path d={d} className="teamcanvas__line" />
              {on && <Pulse d={d} />}
            </g>
          );
        })}
        {extra.map(([from, to]) => {
          const d = curve(from, to);
          return d ? (
            <g key={`${from}>${to}`} className="teamcanvas__edge tone-2 is-live is-extra">
              <path d={d} className="teamcanvas__line" />
              <Pulse d={d} />
            </g>
          ) : null;
        })}
      </svg>
      {layout.pills.map((p) => (
        <span
          key={`${p.parent}:${p.area}`}
          className={`teamcanvas__pill tone-${toneOf(p.area)}`}
          style={{ left: pad + p.x, top: pad + p.y }}
        >
          {areaName(p.area)} · {p.count}
        </span>
      ))}
      {layout.nodes.map((n) => {
        const a = byId.get(n.id);
        if (!a) return null;
        const i = info(a);
        const own = a.description?.trim();
        const description = own || i.superDesc || t("team.noDescription");
        const descriptionEmpty = !own && !i.superDesc;
        return (
          <ContextMenu
            key={n.id}
            items={menu(a)}
            render={
              <div
                className="teamcanvas__node"
                style={{ left: pad + n.x, top: pad + n.y, width: NODE.w, height: NODE.h }}
              />
            }
          >
            <AgentNode
              name={a.name}
              {...(a.slug || a.id ? { slug: a.slug ?? a.id } : {})}
              {...(blobOf(a) ? { blob: blobOf(a) } : {})}
              {...(a.role ? { role: a.role } : {})}
              description={description}
              descriptionEmpty={descriptionEmpty}
              {...(i.lead ? { lead: i.lead } : {})}
              engine={i.engine}
              engineLabel={i.engineLabel}
              stats={i.stats}
              status={i.status}
              selected={selected === a.id}
              dimmed={Boolean(lit && !lit.has(a.id))}
              viewLabel={t("team.view.open")}
              chatLabel={t("team.chat")}
              waitingLabel={t("team.waiting")}
              onOpen={() => onOpen(a)}
              onChat={() => onChat(a)}
              onHover={(on) => setHover(on ? a.id : undefined)}
            />
          </ContextMenu>
        );
      })}
    </ZoomCanvas>
  );
}

/** The dot that travels along a curve while a delegation is in flight. */
function Pulse({ d }: { d: string }) {
  return (
    <circle r="4" className="teamcanvas__pulse">
      <animateMotion dur="1.4s" repeatCount="indefinite" path={d} />
    </circle>
  );
}
