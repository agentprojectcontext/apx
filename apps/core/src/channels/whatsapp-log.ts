import type { Log } from "../log.ts";

/** What the library logs, bounded to one line without error stacks. */
const line = (a: unknown[]) =>
  a
    .map((x) => (typeof x === "string" ? x : JSON.stringify(x, (_k, v) => (v instanceof Error ? v.message : v))))
    .join(" ")
    .slice(0, 400);
const LINKING = /pair|qr|login|connect|stream|logout|restart|regist/i;

/** Baileys exposes its event buffer deadline only through its logger. */
export function whatsappLogger(log: Log | undefined, receiveTimeout: () => void = () => {}) {
  const noop = () => {};
  const warn = (...a: unknown[]) => {
    if (a.includes("Buffer timeout reached, auto-flushing")) receiveTimeout();
    log?.warn({ wa: line(a) }, "whatsapp");
  };
  const info = (...a: unknown[]) => {
    const text = line(a);
    if (LINKING.test(text)) log?.info({ wa: text }, "whatsapp");
  };
  const self: Record<string, unknown> = { level: "info", trace: noop, debug: noop, info, warn, error: warn };
  self.fatal = warn;
  self.child = () => self;
  return self;
}
