// What agents did for contacts with the services' tools the owner allowed, read from the runs' own steps and cards: the
// caps and the contact's card count the same thing (DECISIONS.md#d-336).
import { sql as raw } from "kysely";
import { qb, type Sql } from "./sql.ts";

/**
 * A contact's chat reaches a connected service's tool, or one the owner made (domain/own-tools.ts), only through a
 * grant, so its calls there are all of them.
 */
const service = (column: "s.tool" | "i.tool") =>
  raw<boolean>`(${raw.ref(column)} glob 'mcp_*' or ${raw.ref(column)} glob 'own_*')`;
/** How the result of a call that never reached its service starts. */
export const NOT_SENT = "not sent:";

export type LoggedCall = {
  id: string;
  at: string;
  agent_id: string;
  thread_id: string;
  tool: string;
  args: Record<string, unknown>;
  reads: boolean;
  state: "done" | "failed" | "running" | "waiting" | "declined";
};

const argsOf = (text: string | null): Record<string, unknown> => {
  try {
    const v = JSON.parse(text ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export function attentionLogRepo({ all, one }: Sql) {
  const calls = () =>
    qb
      .selectFrom("steps as s")
      .innerJoin("runs as r", "r.id", "s.run_id")
      .innerJoin("threads as t", "t.id", "r.thread_id")
      .where(service("s.tool"))
      .where((eb) => eb.or([eb("t.person_id", "is not", null), eb("t.channel", "is not", null)]));
  const total = (n: { n: number | string | bigint } | undefined) => Number(n?.n ?? 0);
  return {
    /** Calls of one tool since a moment, for a contact wherever they write, or in a room. */
    callsOf(o: { tool: string; person?: string | undefined; thread: string; since: string }): number {
      return total(
        one(
          calls()
            .select((eb) => eb.fn.countAll<number>().as("n"))
            .where("s.tool", "=", o.tool)
            .where("s.started_at", ">=", o.since)
            .where(o.person ? "t.person_id" : "t.id", "=", o.person ?? o.thread),
        ),
      );
    },
    /** Changes sent on a whole account, one that failed or timed out included: it may have been made. */
    changesOn(channel: string, since: string): number {
      return total(
        one(
          calls()
            .select((eb) => eb.fn.countAll<number>().as("n"))
            .where("t.channel", "=", channel)
            .where("s.effect", "!=", "none")
            .where(raw<boolean>`not (s.state = 'error' and instr(coalesce(s.result, ''), ${NOT_SENT}) = 1)`)
            .where("s.started_at", ">=", since),
        ),
      );
    },
    callsIn(run: string): number {
      return total(
        one(
          calls()
            .select((eb) => eb.fn.countAll<number>().as("n"))
            .where("s.run_id", "=", run),
        ),
      );
    },
    /** Cards everyone who writes on an account left waiting for the owner since a moment. */
    waitingOn(channel: string, since: string): number {
      return total(
        one(
          qb
            .selectFrom("pending_inputs as i")
            .innerJoin("threads as t", "t.id", "i.thread_id")
            .select((eb) => eb.fn.countAll<number>().as("n"))
            .where(service("i.tool"))
            .where("t.channel", "=", channel)
            .where("t.kind", "=", "channel")
            .where("i.state", "=", "pending")
            .where("i.created_at", ">=", since)
            .where("i.expires_at", ">", new Date().toISOString()),
        ),
      );
    },
    /** What the owner was asked for a contact, or in a room, since a moment, and all that still waits for them. */
    asked(o: { person?: string | undefined; thread: string; since: string }) {
      return all(
        qb
          .selectFrom("pending_inputs as i")
          .innerJoin("threads as t", "t.id", "i.thread_id")
          .select(["i.id", "i.tool", "i.args", "i.state", "i.expires_at", "i.created_at", "i.detail"])
          .where(service("i.tool"))
          .where((eb) => eb.or([eb("i.created_at", ">=", o.since), eb("i.state", "=", "pending")]))
          .where(o.person ? "t.person_id" : "t.id", "=", o.person ?? o.thread),
      ).map((r) => ({ ...r, args: argsOf(r.args) }));
    },
    /** The latest for one contact: what ran, and what waits for the owner or they said no to. */
    of(person: string, limit: number): LoggedCall[] {
      const ran = all(
        calls()
          .select(["s.id", "s.started_at", "r.agent_id", "r.thread_id", "s.tool", "s.args", "s.effect", "s.state"])
          .where("t.person_id", "=", person)
          .orderBy("s.started_at", "desc")
          .limit(limit),
      ).map(
        (r): LoggedCall => ({
          id: r.id,
          at: r.started_at,
          agent_id: r.agent_id,
          thread_id: r.thread_id,
          tool: r.tool,
          args: argsOf(r.args),
          reads: r.effect === "none",
          state: r.state === "ok" ? "done" : r.state === "running" ? "running" : "failed",
        }),
      );
      const asked = all(
        qb
          .selectFrom("pending_inputs as i")
          .innerJoin("threads as t", "t.id", "i.thread_id")
          .select(["i.id", "i.created_at", "i.agent_id", "i.thread_id", "i.tool", "i.args", "i.state"])
          .where("t.person_id", "=", person)
          .where(service("i.tool"))
          .where((eb) =>
            eb.or([
              eb("i.state", "=", "denied"),
              eb.and([eb("i.state", "=", "pending"), eb("i.expires_at", ">", new Date().toISOString())]),
            ]),
          )
          .orderBy("i.created_at", "desc")
          .limit(limit),
      ).map(
        (r): LoggedCall => ({
          id: r.id,
          at: r.created_at,
          agent_id: r.agent_id,
          thread_id: r.thread_id,
          tool: r.tool ?? "",
          args: argsOf(r.args),
          reads: false,
          state: r.state === "denied" ? "declined" : "waiting",
        }),
      );
      return [...ran, ...asked].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
    },
  };
}
