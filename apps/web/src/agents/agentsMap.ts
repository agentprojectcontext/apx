// Where everything goes in the map of agents: each project on top, its agents under it, their channels under them.

export type MapAgent = { id: string; kind: "super" | "project" | "channel" | "free"; project?: string | undefined };
/** An account and the agent that answers people on it. */
export type MapChannel = { id: string; agent: string };

const MAP = {
  agent: { w: 164, h: 116 },
  project: { h: 40 },
  channel: { h: 40, gap: 8 },
  /** Around a group's content, between groups, and from one level to the next. */
  pad: 12,
  apart: 18,
  drop: 30,
  /** Down to an agent's face, where a line from the side ends, and half of the face. */
  face: 40,
  half: 38,
} as const;

export type Placed = { id: string; x: number; y: number; w: number; h: number };
type Tie = { from: string; to: string; d: string };
export type AgentsMap = {
  /** What belongs together, and who is in it: a project with its agents, or an agent of its own. */
  groups: (Placed & { ids: string[] })[];
  projects: Placed[];
  agents: Placed[];
  channels: Placed[];
  ties: Tie[];
  width: number;
  height: number;
};
export type Room = { w: number; h: number };

type Group = { project?: string; agents: MapAgent[] };
/** A group drawn at 0,0, to be moved to its place. */
type Drawn = Omit<AgentsMap, "groups" | "ties"> & { id: string; ties: { from: string; to: string; side: boolean }[] };

/** Few agents side by side; many in a block about as wide as a screen. */
const columns = (n: number) => (n <= 3 ? n : Math.round(Math.sqrt(n * 1.15)));

function draw(g: Group, channels: readonly MapChannel[]): Drawn {
  const { pad, agent, project, channel, drop } = MAP;
  const cols = columns(g.agents.length);
  const width = cols * agent.w + pad * 2;
  const out: Drawn = {
    id: g.project ?? g.agents[0]?.id ?? "",
    projects: [],
    agents: [],
    channels: [],
    ties: [],
    width,
    height: 0,
  };
  let y: number = pad;
  if (g.project) {
    const w = Math.min(width - pad * 2, 240);
    out.projects.push({ id: g.project, x: (width - w) / 2, y, w, h: project.h });
    y += project.h + drop;
  }
  for (let i = 0; i < g.agents.length; i += cols) {
    const row = g.agents.slice(i, i + cols);
    // A row that is not full stays in the middle, under its project.
    const left = i === 0 ? pad + ((cols - row.length) * agent.w) / 2 : pad;
    let tall: number = agent.h;
    row.forEach((a, n) => {
      const x = left + n * agent.w;
      out.agents.push({ id: a.id, x, y, w: agent.w, h: agent.h });
      if (g.project) out.ties.push({ from: g.project, to: a.id, side: i > 0 });
      const own = channels.filter((c) => c.agent === a.id);
      own.forEach((c, k) => {
        const top = y + agent.h + 16 + k * (channel.h + channel.gap);
        out.channels.push({ id: c.id, x: x + 6, y: top, w: agent.w - 12, h: channel.h });
        out.ties.push({ from: a.id, to: c.id, side: false });
        tall = Math.max(tall, top + channel.h - y);
      });
    });
    y += tall + 6;
  }
  out.height = y - 6 + pad;
  return out;
}

/** Fills shelves left to right; a short group goes under another where the shelf has room left. */
function shelve(sizes: readonly { width: number; height: number }[], limit: number) {
  const spots: { x: number; y: number }[] = [];
  let [x, top, tall, width] = [0, 0, 0, 0];
  let piles: { x: number; w: number; bottom: number }[] = [];
  for (const s of sizes) {
    const pile = piles.find((p) => p.w >= s.width && p.bottom + MAP.apart + s.height <= top + tall);
    if (pile) {
      spots.push({ x: pile.x, y: pile.bottom + MAP.apart });
      pile.bottom += MAP.apart + s.height;
      continue;
    }
    if (piles.length && x + s.width > limit) {
      top += tall + MAP.apart;
      [x, tall, piles] = [0, 0, []];
    }
    spots.push({ x, y: top });
    piles.push({ x, w: s.width, bottom: top + s.height });
    tall = Math.max(tall, s.height);
    x += s.width + MAP.apart;
    width = Math.max(width, x - MAP.apart);
  }
  return { spots, width, height: top + tall };
}

/** The row length that shows everything biggest in the room there is; one single row when it already fits. */
function arrange(sizes: readonly { width: number; height: number }[], room: Room) {
  const all = sizes.reduce((sum, s) => sum + s.width + MAP.apart, 0);
  let best = shelve(sizes, all);
  const scale = (p: { width: number; height: number }) => Math.min(1, room.w / p.width, room.h / p.height);
  for (let limit = all; limit > MAP.agent.w; limit -= MAP.agent.w / 2) {
    const next = shelve(sizes, limit);
    if (scale(next) > scale(best) + 0.001) best = next;
  }
  return best;
}

/**
 * The super-agent first, then each project with its agents (the big ones first, so rows are even), then the agents of a
 * channel and the ones with nothing yet. Rows are as long as it takes for everything to show in the room there is.
 */
export function placeAgents(
  agents: readonly MapAgent[],
  projects: readonly string[],
  channels: readonly MapChannel[],
  room: Room,
): AgentsMap {
  const map: AgentsMap = { groups: [], projects: [], agents: [], channels: [], ties: [], width: 0, height: 0 };
  const known = new Set(agents.map((a) => a.id));
  const single = (kind: MapAgent["kind"]): Group[] =>
    agents
      .filter((a) => a.kind === kind && (kind === "super" || !(a.project && projects.includes(a.project))))
      .map((a) => ({ agents: [a] }));
  const teams: Group[] = projects
    .map((p) => ({ project: p, agents: agents.filter((a) => a.kind !== "super" && a.project === p) }))
    .filter((g) => g.agents.length);
  const drawn = [
    ...single("super").map((g) => draw(g, channels)),
    ...teams.map((g) => draw(g, channels)).sort((a, b) => b.height - a.height),
    ...[...single("channel"), ...single("free")].map((g) => draw(g, channels)),
    ...channels.filter((c) => !known.has(c.agent)).map((c) => alone(c)),
  ];
  const { spots, width, height } = arrange(drawn, room);
  drawn.forEach((g, i) => {
    const at = spots[i];
    if (!at) return;
    const move = (n: Placed): Placed => ({ ...n, x: n.x + at.x, y: n.y + at.y });
    map.projects.push(...g.projects.map(move));
    map.agents.push(...g.agents.map(move));
    map.channels.push(...g.channels.map(move));
    const nodes = new Map([...g.projects, ...g.agents, ...g.channels].map((n) => [n.id, move(n)]));
    map.groups.push({ id: g.id, x: at.x, y: at.y, w: g.width, h: g.height, ids: [...nodes.keys()] });
    for (const tie of g.ties) {
      const [a, b] = [nodes.get(tie.from), nodes.get(tie.to)];
      if (a && b) map.ties.push({ from: tie.from, to: tie.to, d: line(a, b, tie.side) });
    }
  });
  return { ...map, width, height };
}

/** An account nobody of these answers on still shows. */
function alone(c: MapChannel): Drawn {
  const { pad, agent, channel } = MAP;
  const spot = { id: c.id, x: pad + 6, y: pad, w: agent.w - 12, h: channel.h };
  return {
    id: c.id,
    projects: [],
    agents: [],
    channels: [spot],
    ties: [],
    width: agent.w + pad * 2,
    height: channel.h + pad * 2,
  };
}

/** From the bottom of one to the top of the other; `side`: past the rows in between, and in from its left. */
function line(a: Placed, b: Placed, side: boolean): string {
  const [x1, y1, x2] = [a.x + a.w / 2, a.y + a.h, b.x + b.w / 2];
  if (side) {
    const face = b.y + MAP.face;
    const turn = y1 + MAP.drop / 2;
    return `M ${x1} ${y1} C ${x1} ${turn} ${b.x} ${turn} ${b.x} ${y1 + MAP.drop} V ${face - 12} Q ${b.x} ${face} ${b.x + 12} ${face} H ${x2 - MAP.half}`;
  }
  if (Math.abs(x1 - x2) < 1) return `M ${x1} ${y1} V ${b.y}`;
  const mid = (y1 + b.y) / 2;
  return `M ${x1} ${y1} C ${x1} ${mid} ${x2} ${mid} ${x2} ${b.y}`;
}

/** What lights up with one of them: itself and everything tied to it. */
export function tiedTo(ties: readonly { from: string; to: string }[], id: string): Set<string> {
  const lit = new Set([id]);
  for (const t of ties) {
    if (t.from === id) lit.add(t.to);
    if (t.to === id) lit.add(t.from);
  }
  return lit;
}
