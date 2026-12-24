// Where everything goes in the map of agents: projects on the left, agents in the middle, channels on the right.

export type MapAgent = { id: string; kind: "super" | "project" | "channel" | "free"; project?: string | undefined };
/** An account and the agent that answers people on it. */
export type MapChannel = { id: string; agent: string };

export const MAP = {
  project: { x: 0, w: 210, h: 52 },
  agent: { x: 300, w: 290, h: 92 },
  channel: { x: 680, w: 240, h: 52 },
  /** Between two agents of one project, and between one group and the next. */
  near: 4,
  apart: 24,
  head: 40,
  width: 920,
} as const;

export type Placed = { id: string; x: number; y: number; w: number; h: number };
export type Tie = { from: string; to: string };
export type AgentsMap = {
  projects: Placed[];
  agents: Placed[];
  channels: Placed[];
  ties: Tie[];
  height: number;
};

/**
 * The super-agent first, then each project beside its agents, then the ones of a channel and the ones with nothing yet.
 * A channel sits beside whoever answers people on it, and an agent with several takes the room they need.
 */
export function placeAgents(
  agents: readonly MapAgent[],
  projects: readonly string[],
  channels: readonly MapChannel[],
): AgentsMap {
  const map: AgentsMap = { projects: [], agents: [], channels: [], ties: [], height: 0 };
  const known = new Set(agents.map((a) => a.id));
  const groups: { project?: string; agents: MapAgent[] }[] = [
    ...agents.filter((a) => a.kind === "super").map((a) => ({ agents: [a] })),
    ...projects.map((p) => ({ project: p, agents: agents.filter((a) => a.kind !== "super" && a.project === p) })),
    ...(["channel", "free"] as const).flatMap((kind) =>
      agents
        .filter((a) => a.kind === kind && !(a.project && projects.includes(a.project)))
        .map((a) => ({ agents: [a] })),
    ),
  ].filter((g) => g.agents.length);
  let y: number = MAP.head;
  const stack = (at: number, list: readonly MapChannel[]) =>
    list.forEach((c, i) => {
      map.channels.push({
        id: c.id,
        x: MAP.channel.x,
        y: at + i * (MAP.channel.h + 8),
        w: MAP.channel.w,
        h: MAP.channel.h,
      });
    });
  const tall = (n: number) => (n ? n * (MAP.channel.h + 8) - 8 : 0);
  for (const g of groups) {
    const top = y;
    for (const a of g.agents) {
      const own = channels.filter((c) => c.agent === a.id);
      const h = Math.max(MAP.agent.h, tall(own.length));
      map.agents.push({ id: a.id, x: MAP.agent.x, y: y + (h - MAP.agent.h) / 2, w: MAP.agent.w, h: MAP.agent.h });
      stack(y + (h - tall(own.length)) / 2, own);
      if (g.project) map.ties.push({ from: g.project, to: a.id });
      y += h + MAP.near;
    }
    if (g.project) {
      const middle = (top + y - MAP.near) / 2;
      map.projects.push({
        id: g.project,
        x: MAP.project.x,
        y: middle - MAP.project.h / 2,
        w: MAP.project.w,
        h: MAP.project.h,
      });
    }
    y += MAP.apart - MAP.near;
  }
  const alone = channels.filter((c) => !known.has(c.agent));
  stack(y, alone);
  y += alone.length ? tall(alone.length) + MAP.apart : 0;
  for (const c of channels) if (known.has(c.agent)) map.ties.push({ from: c.agent, to: c.id });
  map.height = y - MAP.apart;
  return map;
}

/** What lights up with one of them: itself and everything tied to it. */
export function tiedTo(ties: readonly Tie[], id: string): Set<string> {
  const lit = new Set([id]);
  for (const t of ties) {
    if (t.from === id) lit.add(t.to);
    if (t.to === id) lit.add(t.from);
  }
  return lit;
}
