// tasks.work: what was done on a task, for the owner to look at (DECISIONS.md#d-326).

import type { Store } from "../domain/store.ts";
import { notFound } from "../errors.ts";
import type { Handlers } from "./router.ts";

export function taskWorkHandlers(store: Store) {
  return {
    "tasks.work": ({ task, before }, ctx) => {
      const found = store.tasks.get(task);
      if (!found) throw notFound("task unavailable");
      // As in tasks.get: what a client's chat holds is only the owner's to read.
      const owner = !ctx.agent && !ctx.client && !ctx.channel;
      const readable = (id: string): boolean =>
        Boolean(store.threads.get(id)) && (owner || !store.threads.context(id).client);
      // Its own chat, its agents' and the teammates' asked from them; a subtask has a log of its own.
      const own = [found.thread_id, ...store.threads.byTask(found.id).map((t) => t.id)];
      const asked = own.flatMap((id) => store.threads.family(id)).filter((id) => store.threads.get(id)?.kind === "a2a");
      return store.taskWork({ task, before, threads: [...new Set([...own, ...asked])].filter(readable) });
    },
  } satisfies Partial<Handlers>;
}
