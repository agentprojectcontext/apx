// A page something on this computer serves to itself (a preview an agent started), reached from the owner's other devices:
// Tailscale serves its port on the tailnet, private to them, while it is in use. See DECISIONS.md#d-351.
import fs from "node:fs";
import path from "node:path";
import { type AccessMode, isOwnPage, tailscaleDnsName } from "@apx/protocol";
import type { TailscaleRun } from "./access.ts";

const FILE = "page-links.json";
/** One nobody opened again for this long stops being served. */
const KEEP_MS = 12 * 3600_000;
const ANSWER_MS = 2500;
/** Where to look for a free port when the page's own is taken on the tailnet. */
const SPARE = { from: 10_443, count: 200 };

type Served = Record<string, string>;
export type PageOpened = { url: string } | { problem: "down" | "only_here" };

/** Whether a web page answers there; anything that does not speak HTTP is never shared. */
async function webAnswers(origin: string): Promise<boolean> {
  try {
    const r = await fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(ANSWER_MS) });
    await r.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

/** What Tailscale already serves here, by port: APX's and anyone else's. */
function portsTaken(out: string): Set<string> {
  const s = JSON.parse(out || "{}") as { TCP?: object; Web?: object; AllowFunnel?: object };
  const named = [...Object.keys(s.Web ?? {}), ...Object.keys(s.AllowFunnel ?? {})].map(
    (h) => h.split(":").at(-1) ?? "",
  );
  return new Set([...Object.keys(s.TCP ?? {}), ...named]);
}

export function createPageLinks(deps: {
  home: string;
  mode: () => AccessMode;
  /** The core's own port, already served at the tailnet's name. */
  port: () => number;
  tailscale: () => TailscaleRun | undefined;
  answers?: (origin: string) => Promise<boolean>;
}) {
  const file = path.join(deps.home, FILE);
  const answers = deps.answers ?? webAnswers;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Page origin → the port it is served on. */
  const read = (): Served => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as Served;
    } catch {
      return {};
    }
  };
  const write = (s: Served) => fs.writeFileSync(file, JSON.stringify(s), { mode: 0o600 });
  // One at a time: two opens never pick the same port.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(what: () => Promise<T>): Promise<T> => {
    const next = queue.then(what, what);
    queue = next.catch(() => {});
    return next;
  };

  async function stop(origin: string): Promise<void> {
    clearTimeout(timers.get(origin));
    timers.delete(origin);
    const { [origin]: port, ...rest } = read();
    if (port === undefined) return;
    await deps.tailscale()?.(["serve", `--https=${port}`, "off"]);
    write(rest);
  }
  const keep = (origin: string) => {
    clearTimeout(timers.get(origin));
    const timer = setTimeout(() => void inTurn(() => stop(origin)), KEEP_MS);
    timer.unref();
    timers.set(origin, timer);
  };

  async function reach(url: URL): Promise<PageOpened> {
    const run = deps.mode() === "tailscale" ? deps.tailscale() : undefined;
    const st = await run?.(["status", "--json"]);
    const name = st?.ok ? tailscaleDnsName(st.out) : undefined;
    if (!run || !name) return { problem: "only_here" };
    const at = (port: string) => ({
      url: `https://${name}${port && `:${port}`}${url.pathname}${url.search}${url.hash}`,
    });
    if (url.port === String(deps.port())) return at("");
    const now = await run(["serve", "status", "--json"]);
    if (!now.ok) return { problem: "only_here" };
    const taken = portsTaken(now.out);
    const served = read();
    const had = served[url.origin];
    if (had && taken.has(had)) {
      keep(url.origin);
      return at(had);
    }
    const wanted = url.port || "10080";
    const spare = Array.from({ length: SPARE.count }, (_, i) => String(SPARE.from + i));
    const port = [wanted, ...spare].find((p) => !taken.has(p) && p !== String(deps.port()));
    if (!port) return { problem: "only_here" };
    const target = `${url.protocol === "https:" ? "https+insecure" : "http"}://127.0.0.1:${url.port || (url.protocol === "https:" ? 443 : 80)}`;
    if (!(await run(["serve", "--bg", `--https=${port}`, target])).ok) return { problem: "only_here" };
    write({ ...served, [url.origin]: port });
    keep(url.origin);
    return at(port);
  }

  const closeAll = () =>
    inTurn(async () => {
      for (const origin of Object.keys(read())) await stop(origin);
    });

  return {
    /** The address that opens a page of this computer: its own here, one on the tailnet from another device. */
    async open(link: string, here: boolean): Promise<PageOpened> {
      if (!isOwnPage(link)) return { url: link };
      const url = new URL(link);
      // Every name of this computer is one address, so a page is served once.
      if (!here) url.hostname = "127.0.0.1";
      if (!(await answers(url.origin))) return { problem: "down" };
      return here ? { url: link } : inTurn(() => reach(url));
    },
    /** What a core before this one left served, or access moving away from the tailnet. */
    closeAll,
  };
}

export type PageLinks = ReturnType<typeof createPageLinks>;
