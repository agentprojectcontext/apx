import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";

/** Leaves a task that ended for Home to tell: on the office clock, together with the others (home-news.ts). */
export function queueTaskNews(store: Store, task: string, at = new Date()): void {
  const waiting = (store.threads.context(HOME_THREAD_ID).task_news ?? []).filter((n) => n.task !== task);
  store.threads.mergeContext(HOME_THREAD_ID, { task_news: [...waiting, { task, at: at.toISOString() }] });
}
