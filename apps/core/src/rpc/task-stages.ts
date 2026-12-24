// tasks.stages: an agent working for the owner keeps a task's stages, summary and icon. The owner looks at them and
// talks to an agent; nobody outside writes them (DECISIONS.md#d-326).
import type { TaskStageLink } from "@apx/protocol";
import { canReadChat } from "../domain/chat-access.ts";
import { ownerAgentOf } from "../domain/owner-work.ts";
import { fromOutside, proposalFrom, strongestFrom } from "../domain/proposal-source.ts";
import type { Store } from "../domain/store.ts";
import { lookAt } from "../domain/task-active.ts";
import { boardScope, reaches } from "../domain/tasks.ts";
import { badRequest, conflict, notFound, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import { readableMedia } from "./media-access.ts";
import type { Handlers } from "./router.ts";
import { startsDoing, writableTask } from "./task-writer.ts";

/** Findings of an active task kept for the one time a day Home tells them: past these, its agent sums them up. */
const NEWS_KEPT = 12;

export function taskStageHandlers(store: Store) {
  /** A link the caller may read itself: a stage never points where its agent has no way in. */
  const checkLink = (link: TaskStageLink, ctx: CallContext): void => {
    const agent = ownerAgentOf(store, ctx);
    if (link.kind === "url") {
      const url = URL.canParse(link.ref) ? new URL(link.ref) : undefined;
      if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
        throw badRequest("evidence: a web page needs its http or https address, without a user or password in it");
      return;
    }
    if (link.kind === "media") {
      readableMedia(store, link.ref, ctx);
      return;
    }
    if (link.kind === "routine") {
      const routine = store.routines.get(link.ref);
      if (!routine || !reaches(store, boardScope(store, ctx.agent, ctx), routine.project_id))
        throw notFound(`routine ${link.ref}`);
      return;
    }
    const thread = store.threads.get(
      link.kind === "thread" ? link.ref : (store.messages.get(link.ref)?.thread_id ?? ""),
    );
    if (!thread || store.threads.context(thread.id).client || !agent || !canReadChat(store, agent, thread))
      throw notFound(`${link.kind === "thread" ? "chat" : "message"} ${link.ref}`);
  };

  return {
    "tasks.stages": ({ task, summary, icon, look_at, news, stages = [] }, ctx) => {
      const caller = ctx.agent;
      if (!caller || !ownerAgentOf(store, ctx) || fromOutside(store, caller.run_id))
        throw unauthorized("only an agent working for the owner keeps a task's stages");
      const cur = writableTask(store, task, ctx);
      if (cur.state !== "open") throw conflict("the task is closed: reopen it first");
      for (const link of stages.flatMap((s) => s.evidence ?? [])) checkLink(link, ctx);
      if (news && !cur.active_until) throw badRequest("news: only for a task with an end date (until)");
      const look = look_at === undefined ? undefined : lookAt(cur, look_at);
      if (news) {
        const kept = store.threads.context(cur.thread_id).look_news ?? [];
        if (kept.length >= NEWS_KEPT)
          throw conflict("news: the owner has many to read already; put the rest in the summary or tell it tomorrow");
        const look_news = [...kept, { text: news, at: new Date().toISOString() }];
        store.threads.mergeContext(cur.thread_id, { look_news });
      }
      const changed = store.taskStages.change(
        task,
        stages,
        {
          ...(summary !== undefined ? { summary } : {}),
          ...(icon !== undefined ? { icon } : {}),
          ...(look ? { look_at: look } : {}),
          ...(stages.length && startsDoing(store, cur, ctx) ? { status: "doing" } : {}),
          // A proposal's card says what outside content any turn that wrote it had read (DECISIONS.md#d-322).
          ...(cur.proposed
            ? { proposal_from: strongestFrom(cur.proposal_from, proposalFrom(store, caller.run_id)) ?? null }
            : {}),
        },
        { by: caller.id, from: { thread: caller.thread_id, run: caller.run_id } },
      );
      // A stage newly done starts the progress guard's count over (DECISIONS.md#d-188).
      if ((changed.stage_counts?.done ?? 0) > (cur.stage_counts?.done ?? 0))
        store.threads.mergeContext(cur.thread_id, { progress_at: new Date().toISOString() });
      return { task: changed, stages: store.taskStages.list(task) };
    },
  } satisfies Partial<Handlers>;
}
