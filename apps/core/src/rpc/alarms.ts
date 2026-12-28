// The owner's alarms: set, listed and stopped by them or by an agent working for them.
import { publicAlarm } from "../domain/alarms.ts";
import { followsOwner } from "../domain/notices.ts";
import { worksForOwner } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { alarmRef } from "../engine/alarms.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";

const MAX_PENDING = 50;
const MAX_AHEAD_MS = 366 * 24 * 3600_000;
/** A time this little in the past is "now": the model wrote it a moment ago. */
const GRACE_MS = 2 * 60_000;

export function alarmHandlers(store: Store, alarms: { tick(): void }, clock: () => Date = () => new Date()) {
  /** The agent's chat, when an agent calls: only one that works for the owner may make their devices ring. */
  function caller(ctx: CallContext) {
    if (ctx.client) throw unauthorized("an outside app cannot use the owner's alarms");
    if (!ctx.agent) return undefined;
    const thread = store.threads.get(ctx.agent.thread_id);
    if (!thread || !worksForOwner(store, thread)) throw unauthorized("only the owner's own chats can use their alarms");
    return { thread, name: store.agents.get(ctx.agent.id)?.name, run: store.runs.get(ctx.agent.run_id) };
  }
  return {
    "alarms.set": ({ text, at, on, insist }, ctx) => {
      const by = caller(ctx);
      const now = clock();
      const when = at ? new Date(at) : now;
      if (when.getTime() < now.getTime() - GRACE_MS) throw badRequest("that time has passed");
      if (when.getTime() - now.getTime() > MAX_AHEAD_MS) throw badRequest("choose a time within a year");
      if (store.alarms.pending().length >= MAX_PENDING) throw conflict("too many alarms waiting; call one off first");
      const alarm = store.alarms.create({
        text,
        at: when.toISOString(),
        on,
        insist,
        asked: !by || followsOwner(by.run?.input?.origin),
        ...(by ? { thread_id: by.thread.id } : {}),
        ...(by?.name ? { by: by.name } : {}),
      });
      alarms.tick();
      return publicAlarm(store.alarms.get(alarm.id) ?? alarm);
    },
    "alarms.list": (_, ctx) => {
      caller(ctx);
      return { alarms: store.alarms.pending().map(publicAlarm) };
    },
    "alarms.dismiss": ({ id }, ctx) => {
      caller(ctx);
      if (!store.alarms.get(id)) throw notFound("alarm");
      const alarm = store.alarms.settle(id, "done");
      store.notifications.resolve("due", alarmRef(id));
      alarms.tick();
      return publicAlarm(alarm);
    },
  } satisfies Partial<Handlers>;
}
