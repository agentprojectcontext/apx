// The switch of all the owner's projects to one agent each, started once (DECISIONS.md#d-322): which projects, who
// stays in each and how each one ended. Kept in `meta`, so a core that stops halfway goes on with the ones left.
import type { HatsSwitch } from "@apx/protocol";
import { HatsSwitch as Shape } from "@apx/protocol";
import { conflict } from "../errors.ts";
import { now, qb, type Sql } from "./sql.ts";

const KEY = "hats-switch";

export function hatsSwitchRepo(q: Sql, changed: () => void) {
  const read = (): HatsSwitch | undefined => {
    const row = q.one(qb.selectFrom("meta").select("value").where("key", "=", KEY));
    return row ? Shape.parse(JSON.parse(row.value)) : undefined;
  };
  const write = (s: HatsSwitch): HatsSwitch => {
    const value = JSON.stringify(s);
    q.run(
      qb
        .insertInto("meta")
        .values({ key: KEY, value })
        .onConflict((c) => c.column("key").doUpdateSet({ value })),
    );
    changed();
    return s;
  };
  return {
    read,
    /** The same id again answers what it is doing; another one waits for this to end. */
    begin(id: string, projects: HatsSwitch["projects"], backup: string): HatsSwitch {
      return q.tx(() => {
        const last = read();
        if (last?.id === id) return last;
        if (last && last.state !== "done" && last.state !== "stopped") throw conflict("the switch is already going on");
        return write({ id, state: "copying", at: now(), backup, projects });
      });
    },
    set(patch: Partial<Pick<HatsSwitch, "state" | "error" | "seen">>): void {
      const s = read();
      if (s) write({ ...s, ...patch });
    },
    /** How one project stands; the last one to end ends the switch. */
    project(id: string, patch: Partial<HatsSwitch["projects"][number]>): void {
      const s = read();
      if (!s) return;
      const projects = s.projects.map((p) => (p.project === id ? { ...p, ...patch } : p));
      const left = projects.some((p) => p.state === "waiting");
      write({ ...s, projects, state: left ? s.state : "done" });
    },
  };
}
