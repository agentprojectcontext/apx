// The core's last line of defence (DECISIONS.md#d-302): a rejected promise nobody handled is logged and the core keeps
// serving, since every turn's state is durable; an exception nothing caught is logged and the core closes and exits,
// so its supervisor starts a clean one. Neither is swallowed silently.
import type { EventEmitter } from "node:events";
import { errorMessage } from "./errors.ts";
import type { Log } from "./log.ts";

const stackOf = (e: unknown) => (e instanceof Error ? e.stack?.split("\n").slice(0, 8).join("\n") : undefined);

export function guardProcess(o: {
  proc: Pick<EventEmitter, "on">;
  log: Pick<Log, "error">;
  /** Closes the core (when it is up) before the process ends. */
  close: () => Promise<void> | undefined;
  exit: (code: number) => void;
}): void {
  o.proc.on("unhandledRejection", (reason: unknown) => {
    o.log.error({ err: errorMessage(reason, 500), stack: stackOf(reason) }, "a promise failed and nothing handled it");
  });
  let ending = false;
  o.proc.on("uncaughtException", (err: unknown) => {
    o.log.error({ err: errorMessage(err, 500), stack: stackOf(err) }, "an error nothing caught: closing the core");
    if (ending) return;
    ending = true;
    const exit = () => o.exit(1);
    try {
      const closing = o.close();
      if (closing) closing.then(exit, exit);
      else exit();
    } catch {
      exit();
    }
  });
}
