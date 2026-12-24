import "../styles/team.css";
import "./agents.css";
import type { Agent, ChannelInfo } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { ChannelIcon, EmptyState, Icons, PickRow, ProjectTile, SegmentedControl } from "@apx/ui";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentFigure } from "../agent/AgentFigure.tsx";
import { agentRole, hatNow } from "../agent/who.ts";
import { hasWords, wordsOf } from "../common/find.ts";
import { SectionPage } from "../common/SectionPage.tsx";
import { ZoomCanvas } from "../common/ZoomCanvas.tsx";
import { loadChannels, useChannels } from "../data/channels.ts";
import { projectEntries, projectInitial, projectTone } from "../data/identity.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { go, useNav } from "../shell/nav.ts";
import { type Placed, placeAgents, type Room, tiedTo } from "./agentsMap.ts";

const PAD = 20;

/** Every agent at once: each project with its agents under it, and under them the accounts they answer. Or as rows. */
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

  const view = usePrefs((p) => p.agentsView);
  const [query, setQuery] = useState("");
  const paper = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Room>();
  // Opening a card narrows the page: the drawing gets smaller but nothing changes place under the pointer.
  const still = useRef(false);
  still.current = !!open;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the drawing is there only in its view
  useLayoutEffect(() => {
    const el = paper.current;
    if (!el) return;
    const measure = () => {
      const next = { w: el.clientWidth - PAD * 2, h: el.clientHeight - PAD * 2 };
      if (next.w > 0 && next.h > 0)
        setRoom((was) => (was && (still.current || (was.w === next.w && was.h === next.h)) ? was : next));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [view]);

  const projects = useMemo(() => projectEntries(list), [list]);
  const everyone = useMemo(() => Object.values(byId).sort((a, b) => a.name.localeCompare(b.name)), [byId]);
  const words = useMemo(() => wordsOf(query), [query]);
  const { agents, accounts } = useMemo(() => {
    if (!words.length) return { agents: everyone, accounts: channels };
    const names = new Map(projects.map((p) => [p.id, p.name]));
    const found = everyone.filter((a) =>
      hasWords(
        [
          a.name,
          a.role,
          names.get(a.project_id ?? ""),
          ...channels.filter((c) => servedBy(c) === a.id).map((c) => c.label),
        ]
          .filter(Boolean)
          .join(" "),
        words,
      ),
    );
    const ids = new Set(found.map((a) => a.id));
    // An account nobody answers on is found by its own name.
    return {
      agents: found,
      accounts: channels.filter((c) => ids.has(servedBy(c)) || (!byId[servedBy(c)] && hasWords(c.label, words))),
    };
  }, [everyone, channels, projects, words, byId]);
  const map = useMemo(
    () =>
      placeAgents(
        agents.map((a) => ({ id: a.id, kind: agentRole(a, channels), project: a.project_id })),
        projects.map((p) => p.id),
        accounts.map((c) => ({ id: c.id, agent: servedBy(c) })),
        room ?? { w: 1200, h: 700 },
      ),
    [agents, accounts, projects, channels, room],
  );
  const chosen = open === "super" ? everyone.find((a) => a.kind === "secretary")?.id : open;
  const shown = new Set([...map.projects, ...map.agents, ...map.channels].map((n) => n.id));
  // One that went away while hovered must not keep the rest dimmed.
  const lead = hover && shown.has(hover) ? hover : chosen && shown.has(chosen) ? chosen : undefined;
  const lit = lead ? tiedTo(map.ties, lead) : undefined;
  // The one whose card is open is marked; the others stay clear, to pick the next.
  const dims = !!hover && lead === hover;
  const nobody = words.length > 0 && !agents.length && !accounts.length;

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
      className={`agentsmap__node is-${kind}${lit?.has(n.id) ? " is-lit" : ""}${dims && !lit?.has(n.id) ? " is-dim" : ""}`}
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
      className={`agentspage is-${nobody ? "none" : view}`}
      bodyClassName="agentsmap"
      tabs={
        <SegmentedControl
          size="sm"
          label={t("agents.view")}
          className="agentspage__view"
          value={view}
          onValueChange={(v) => setPrefs({ agentsView: v === "list" ? "list" : "map" })}
          options={[
            { value: "map", label: t("agents.view.map"), icon: <Icons.LayoutGrid size={14} /> },
            { value: "list", label: t("agents.view.list"), icon: <Icons.List size={14} /> },
          ]}
        />
      }
      search={{ value: query, onChange: setQuery, placeholder: t("agents.search") }}
    >
      {nobody && (
        <EmptyState icon={<Icons.Search />} title={t("agents.none", { query })}>
          {t("agents.noneHint")}
        </EmptyState>
      )}
      <div className="agentsmap__map" ref={paper}>
        <ZoomCanvas whole width={map.width + PAD * 2} height={map.height + PAD * 2}>
          <div className="agentsmap__stage" style={{ left: PAD, top: PAD }}>
            {map.groups.map((g) => (
              <div
                key={g.id}
                className={`agentsmap__group${dims && !g.ids.some((id) => lit?.has(id)) ? " is-dim" : ""}`}
                style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
              />
            ))}
            <svg className="teamcanvas__edges" width={map.width} height={map.height} aria-hidden="true">
              {map.ties.map((tie) => {
                const on = lead && (tie.from === lead || tie.to === lead);
                return (
                  <path
                    key={`${tie.from}>${tie.to}`}
                    d={tie.d}
                    className={`agentsmap__tie${on ? " is-lit" : dims ? " is-dim" : ""}`}
                  />
                );
              })}
            </svg>
            {map.projects.map((n) => {
              const p = projects.find((x) => x.id === n.id);
              if (!p) return null;
              return node(
                n,
                "project",
                t("agents.openProject", { name: p.name }),
                () => go.project(p.id, "overview"),
                <>
                  <ProjectTile initial={projectInitial(p.name)} tone={projectTone(p.id)} size={24} />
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
                  <AgentFigure agent={a} size={64} />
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
                  <ChannelIcon channel={c.type} size={22} />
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
            ...channels.filter((c) => servedBy(c) === a.id).map((c) => c.label),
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

const servedBy = (c: ChannelInfo) => c.contacts_agent_id ?? c.agent_id;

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
