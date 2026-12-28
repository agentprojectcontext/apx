// Alarms kept until they ring, so one set before a restart still rings after it.
import type { Alarm } from "@apx/protocol";
import type { Selectable } from "kysely";
import type { Bus } from "../bus.ts";
import type { AlarmsTable } from "../db/schema.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";

/** Ones that ended are dropped after this long. */
const KEEP_MS = 30 * 24 * 3600_000;

/** `asked`: it follows the owner's word, so it rings in their quiet hours too. */
export type AlarmRecord = Alarm & { asked: boolean };

const toAlarm = (r: Selectable<AlarmsTable>): AlarmRecord => ({
  id: r.id,
  text: r.text,
  at: r.at,
  on: r.rings_on as Alarm["on"],
  ...opt("thread_id", r.thread_id),
  ...opt("by", r.by_name),
  ...(r.insist ? { insist: true } : {}),
  state: r.state as Alarm["state"],
  created_at: r.created_at,
  asked: r.asked === 1,
});

/** An alarm as devices and agents see it. */
export const publicAlarm = ({ asked, ...alarm }: AlarmRecord): Alarm => (asked ? alarm : { ...alarm, soft: true });

export function alarmsRepo({ one, all, run }: Sql, bus: Bus) {
  const get = (id: string) => {
    const r = one(qb.selectFrom("alarms").selectAll().where("id", "=", id));
    return r ? toAlarm(r) : undefined;
  };
  const told = (id: string): AlarmRecord => {
    const alarm = get(id) as AlarmRecord;
    bus.emit({ type: "alarm.updated", alarm: publicAlarm(alarm) });
    return alarm;
  };
  return {
    get,
    create(
      a: Pick<AlarmRecord, "text" | "at" | "on" | "asked" | "insist"> & { thread_id?: string; by?: string },
    ): AlarmRecord {
      run(
        qb
          .deleteFrom("alarms")
          .where("state", "!=", "pending")
          .where("at", "<", new Date(Date.now() - KEEP_MS).toISOString()),
      );
      const id = newId("alarm");
      run(
        qb.insertInto("alarms").values({
          id,
          text: a.text,
          at: a.at,
          rings_on: a.on,
          thread_id: a.thread_id ?? null,
          by_name: a.by ?? null,
          asked: a.asked ? 1 : 0,
          insist: a.insist ? 1 : 0,
          state: "pending",
          created_at: now(),
        }),
      );
      return told(id);
    },
    pending(): AlarmRecord[] {
      return all(qb.selectFrom("alarms").selectAll().where("state", "=", "pending").orderBy("at").orderBy("id")).map(
        toAlarm,
      );
    },
    settle(id: string, state: Exclude<Alarm["state"], "pending">): AlarmRecord {
      run(qb.updateTable("alarms").set({ state }).where("id", "=", id));
      return told(id);
    },
  };
}
