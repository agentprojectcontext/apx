import type { RunEndReason, RunFailure, RunState, Thread } from "@apx/protocol";

// Checked in order: a usage limit often travels as an HTTP 4xx, and a connection timeout is a missing connection.
const KINDS: [RunFailure, RegExp][] = [
  ["limit", /usage.?limit|quota|rate.?limit|too many requests|http 429|freetiererror/i],
  ["network", /fetch failed|enotfound|eai_again|econnrefused|econnreset|enetunreach|ehostunreach|socket hang up/i],
  ["timeout", /ran out of time|timed? ?out|no progress|idle timeout|may work and was stopped/i],
  ["signed_out", /http 401|unauthori[sz]ed|signed out|sign in again|invalid.{0,10}api.?key|token.{0,20}expired/i],
  ["down", /http 5\d\d|overloaded|service unavailable|bad gateway|empty stream/i],
  ["refused", /http 4\d\d|invalid_request|forbidden|not supported/i],
  ["restart", /restart|shutting down/i],
];

/** Why a run failed, as a kind the apps word for a person, from the error the run kept (`end_reason` first). */
export function failureOf(error: string | null | undefined, endReason?: string | null): RunFailure | undefined {
  if (endReason === "provider_limit") return "limit";
  if (endReason === "deadline") return "timeout";
  if (!error) return undefined;
  return KINDS.find(([, re]) => re.test(error))?.[0] ?? "other";
}

/** When a limit lifts, in the owner's time zone: the time alone today, else the date too. */
export function resetLabel(iso: string, timeZone: string | undefined, now = new Date()): string {
  const at = new Date(iso);
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone });
  const time = at.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
  return day(at) === day(now) ? time : `${day(at)} ${time}`;
}

/** What a turn a restart cut off keeps as its error, and what its chat's last line says. */
export const INTERRUPTED = { error: "interrupted by a restart", preview: "Interrupted by a restart of APX." } as const;

type Ended = {
  state: RunState;
  error?: string | null | undefined;
  end_reason?: RunEndReason | string | null | undefined;
  resets_at?: string | null | undefined;
};

/** How a run that did not finish is told, as a notice every app words in its language (protocol notices.ts). */
export function endNotice(run: Ended, timeZone: string | undefined): NonNullable<Thread["preview_notice"]> | undefined {
  if (run.state === "canceled") return { code: "run.canceled" };
  if (run.state !== "failed") return undefined;
  if (run.end_reason === "provider_limit")
    return {
      code: "run.noModel",
      vars: run.resets_at
        ? { variant: "limit", until: resetLabel(run.resets_at, timeZone) }
        : { variant: "limitUnknown" },
    };
  if (run.error === INTERRUPTED.error) return { code: "run.interrupted" };
  const kind = failureOf(run.error, run.end_reason);
  return { code: "run.failed", vars: kind && kind !== "other" ? { variant: kind } : {} };
}
