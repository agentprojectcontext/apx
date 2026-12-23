// tasks.work: what was done on a task, for the owner to look at (DECISIONS.md#d-326).

import type { Store } from "../domain/store.ts";
import { boardScope, reaches } from "../domain/tasks.ts";
import { notFound } from "../errors.ts";
import type { Handlers } from "./router.ts";

export function taskWorkHandlers(store: Store) {
  return {
    "tasks.work": ({ task, before }, ctx) => {
      // As in tasks.get: a caller reads its own project's, and what a client's chat holds is only the owner's.
      const scope = boardScope(store, ctx.agent, ctx);
      const found = store.tasks.get(task);
      if (!found || !reaches(store, scope, found.project_id)) throw notFound("task unavailable");
      const owner = ctx.actor === "human" && !ctx.agent && !ctx.client && !ctx.channel;
      const readable = (id: string): boolean => {
        const thread = store.threads.get(id);
        return Boolean(
          thread && (owner || !store.threads.context(id).client) && reaches(store, scope, thread.project_id),
        );
      };
      // Its own chat, its agents' and the teammates' asked from them; a subtask has a log of its own.
      const own = [found.thread_id, ...store.threads.byTask(found.id).map((t) => t.id)];
      const asked = own.flatMap((id) => store.threads.family(id)).filter((id) => store.threads.get(id)?.kind === "a2a");
      return store.taskWork({ task, before, threads: [...new Set([...own, ...asked])].filter(readable) });
    },
  } satisfies Partial<Handlers>;
}
