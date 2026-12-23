// Switches all the owner's projects to one agent each once they start it (DECISIONS.md#d-322): a copy of the store, then
// one project at a time, each whole or not at all. One with work under way waits; a core that stops goes on where it was.
import { setImmediate as breathe } from "node:timers/promises";
import type { HatsSwitch } from "@apx/protocol";
import type { Bus } from "../bus.ts";
import { copyRoom, copyStore } from "../db/copy.ts";
import type { HatsPick } from "../domain/project-hats-plan.ts";
import { TERMINAL } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage, notFound } from "../errors.ts";
import type { Log } from "../log.ts";
import { modeOf, withProjectAutonomy } from "../tools/policy.ts";
import type { BackgroundCheck } from "./background.ts";

/** Who stays in a project, with the mode each of its agents works in. Here "accept edits" does what "auto" does. */
export const hatsPick = (store: Store, agent: string | undefined): HatsPick => ({
  agent,
  mode: (id) => {
    const a = store.agents.get(id);
    if (!a) throw notFound(`agent ${id}`);
    const mode = modeOf(withProjectAutonomy(store, a));
    return mode === "accept_edits" ? "auto" : mode;
  },
});

type Row = HatsSwitch["projects"][number];
const active = (s: HatsSwitch | undefined): s is HatsSwitch => s?.state === "copying" || s?.state === "going";
const nameOfCopy = (at: Date) =>
  `apx-before-one-agent-${at.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}.db`;

export type AllHats = ReturnType<typeof createAllHats>;

export function createAllHats(o: {
  store: Store;
  bus: Bus;
  home: string;
  log: Log;
  /** The owner is asked to switch; off, each project stays as it is until they ask for it. */
  asks?: boolean;
  copy?: typeof copyStore;
  room?: typeof copyRoom;
}) {
  const { store, home, log } = o;
  const stopping = new AbortController();
  let going: Promise<void> | undefined;
  let again = false;
  let on = active(store.hatsSwitch.read());
  // Who is in each project changed since it was last settled.
  let changed = true;

  const teams = () => {
    const by = new Map<string, string[]>();
    for (const a of store.agents.list())
      if (a.project_id && a.kind === "agent") by.set(a.project_id, [...(by.get(a.project_id) ?? []), a.id]);
    return store.projects.list().flatMap((p) => (p.hats ? [] : [{ id: p.id, agents: by.get(p.id) ?? [] }]));
  };

  /** The projects the owner still has to say yes to. One they undid, or that could not switch, is theirs to ask for. */
  function due(): string[] {
    if (!o.asks || on) return [];
    const last = store.hatsSwitch.read();
    const failed = new Set(last?.projects.flatMap((p) => (p.state === "failed" ? [p.project] : [])));
    return teams().flatMap((p) =>
      p.agents.length > 1 && !failed.has(p.id) && store.projectHats.receipt(p.id)?.state !== "restored" ? [p.id] : [],
    );
  }

  /** Once the owner started it: the projects with a single agent, and the ones switched before by older rules. */
  function settle(): void {
    if (!o.asks || !changed || !["going", "done"].includes(store.hatsSwitch.read()?.state ?? "")) return;
    for (const p of teams()) if (p.agents[0] && p.agents.length === 1) store.projectHats.single(p.id, p.agents[0]);
    for (const p of store.projects.list()) if (p.hats) store.projectHats.renew(p.id);
    changed = false;
  }

  /** Switches one project, says what it waits for, or leaves it as it was. */
  function one(p: Row): void {
    try {
      store.tx(() => {
        const there = store.projects.list().some((x) => x.id === p.project);
        if (!there || store.projectHats.on(p.project))
          return store.hatsSwitch.project(p.project, {
            state: store.projectHats.receipt(p.project)?.id === p.id ? "done" : "skipped",
            waits: undefined,
          });
        const pick = hatsPick(store, p.agent);
        const { blockers, revision } = store.projectHats.plan(p.project, pick);
        // Its agents changed since: there is nobody to switch, or the one picked is gone.
        if (blockers.some((b) => b.code === "no_agents"))
          return store.hatsSwitch.project(p.project, { state: "skipped", waits: undefined });
        if (blockers.length) {
          if (JSON.stringify(blockers) !== JSON.stringify(p.waits))
            store.hatsSwitch.project(p.project, { waits: blockers });
          return;
        }
        store.projectHats.apply(p.project, pick, p.id, revision);
        store.hatsSwitch.project(p.project, { state: "done", waits: undefined });
      });
    } catch (err) {
      log.warn({ project: p.project, err: errorMessage(err) }, "hats: a project stays as it was");
      store.hatsSwitch.project(p.project, { state: "failed", waits: undefined });
    }
  }

  async function copied(s: HatsSwitch): Promise<boolean> {
    if (s.state === "going") return true;
    const fail = (error: "no_room" | "copy_failed") => {
      store.hatsSwitch.set({ state: "stopped", error });
      return false;
    };
    try {
      if (!(await (o.room ?? copyRoom)(home)).fits) return fail("no_room");
      if (stopping.signal.aborted) return false;
      await (o.copy ?? copyStore)(home, s.backup, stopping.signal);
    } catch (err) {
      // Cut by the core stopping: it is made again on the next start.
      if (stopping.signal.aborted) return false;
      log.warn({ err: errorMessage(err) }, "hats: no copy of the store, so nothing is switched");
      return fail("copy_failed");
    }
    if (stopping.signal.aborted) return false;
    store.hatsSwitch.set({ state: "going" });
    return true;
  }

  async function pass(): Promise<void> {
    const s = store.hatsSwitch.read();
    if (active(s) && (await copied(s)))
      for (const p of s.projects) {
        if (p.state !== "waiting") continue;
        // The core answers between one project and the next.
        await breathe();
        if (stopping.signal.aborted) return;
        one(p);
      }
    if (!stopping.signal.aborted) settle();
    on = active(store.hatsSwitch.read());
  }

  /** Goes on with what is left; asked while it is at it, it looks once more when it ends. */
  function go(): Promise<void> {
    if (going) again = true;
    else
      going = pass().finally(() => {
        going = undefined;
        if (again && on && !stopping.signal.aborted) void go().catch(failed);
        again = false;
      });
    return going;
  }
  const failed = (err: unknown) => log.warn({ err: errorMessage(err) }, "hats: the switch stopped, tried again soon");

  const offEvents = o.bus.on((e) => {
    if (e.type === "team.updated") changed = true;
    // What a project waited for just ended.
    if (on && e.type === "run.updated" && TERMINAL.has(e.run.state)) void go().catch(failed);
  });

  return {
    due,
    start(id: string, projects: ReadonlyArray<Pick<Row, "project" | "agent" | "asks_more" | "answers">>): HatsSwitch {
      const s = store.hatsSwitch.begin(
        id,
        projects.map((p) => ({ ...p, id: crypto.randomUUID(), state: "waiting" as const })),
        nameOfCopy(new Date()),
      );
      on = active(s);
      if (on) void go().catch(failed);
      return s;
    },
    /** Also goes on after a restart, and with what waited for something no turn tells about. */
    check: { id: "all-hats", everyMs: 15_000, run: () => (on ? go() : settle()) } satisfies BackgroundCheck,
    async close(): Promise<void> {
      offEvents();
      stopping.abort();
      await going?.catch(failed);
    },
  };
}
