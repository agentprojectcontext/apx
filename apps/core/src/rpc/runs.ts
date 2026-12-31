import { publicInput } from "../domain/inputs.ts";
import { RUN_CONTEXTS_KEPT } from "../domain/run-contexts.ts";
import { publicRun } from "../domain/runs.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import type { Engine } from "../engine/engine.ts";
import { dispatchQueued } from "../engine/waiting.ts";
import { notFound, unauthorized } from "../errors.ts";
import type { createPublicationService } from "../public-artifacts/service.ts";
import type { Handlers } from "./router.ts";

/** Runs of a thread (pending inputs, answers, waits) and widget prompts, which start one. */
export function runHandlers(
  store: Store,
  engine: Engine,
  publications: Pick<ReturnType<typeof createPublicationService>, "verifyReview">,
) {
  return {
    "runs.pending": ({ thread }) => {
      const proposals = store.messages.pendingProposals(thread);
      return { inputs: engine.pending(thread), ...(proposals.length ? { proposals } : {}) };
    },
    // A channel's answer carries the channel the owner wrote on (set by the channel manager, never by a request).
    "runs.respond": async ({ input, decision, text, scope, artifact_review }, ctx) => {
      const record = store.inputs.get(input);
      const draft = record && publicInput(record).artifact_draft;
      let reviewed: string | undefined;
      if (draft && decision === "approve") {
        if (
          ctx.channel ||
          !artifact_review ||
          !(await publications.verifyReview(draft, artifact_review).catch(() => false))
        )
          throw unauthorized("public_artifact_review_required");
        reviewed = draft;
      }
      return publicInput(engine.respond(input, { decision, text, scope }, Boolean(ctx.channel), reviewed));
    },
    "runs.update_queued": ({ run, text }) => ({ message: engine.editQueued(run, text) }),
    "runs.remove_queued": ({ run }) => {
      engine.removeQueued(run);
      return { removed: true as const };
    },
    "runs.reorder": ({ thread, runs }) => {
      if (!store.threads.get(thread)) throw notFound(`thread ${thread}`);
      return { messages: engine.reorderQueued(thread, runs) };
    },
    "runs.send_now": ({ message }) => engine.sendNow(message),
    "runs.dispatch_queued": ({ message }) => ({ message: dispatchQueued(store, message) }),
    "runs.unsend": ({ message }) => {
      engine.unsend(message);
      return { removed: true as const };
    },
    "runs.list": ({ agent, limit, before }) => {
      const runs = store.runs.byAgent(agent, limit, before);
      const threads = [...new Set(runs.map((r) => r.thread_id))].flatMap((id) => {
        const th = store.threads.get(id);
        return th ? [{ id, title: th.title, kind: th.kind }] : [];
      });
      return { runs: runs.map(publicRun), threads };
    },
    "runs.chats": ({ agent, limit }) => ({ chats: store.runs.chatsOf(agent, limit) }),
    "runs.get": ({ run }) => {
      const r = store.runs.get(run);
      if (!r) throw notFound(`run ${run}`);
      return publicRun(r);
    },
    "runs.context": ({ run }) => {
      if (!store.runs.get(run)) throw notFound(`run ${run}`);
      const c = store.runContexts.get(run);
      if (!c) throw notFound(`the context of run ${run} (only the latest ${RUN_CONTEXTS_KEPT} runs keep it)`);
      return c;
    },
    "runs.wait": async ({ run, timeout_s }) => {
      const r = await engine.wait(run, timeout_s * 1000);
      if (!r) throw notFound(`run ${run}`);
      return publicRun(r);
    },
    /** A widget's sendPrompt(): an input on the thread that owns the widget, marked as coming from it. */
    "surfaces.prompt": ({ surface, text }) => {
      const s = store.surfaces.get(surface);
      if (!s) throw notFound(`surface ${surface}`);
      const threadId = s.thread_id ?? HOME_THREAD_ID;
      const agent = store.agents.get(store.threads.get(threadId)?.agent_ids[0] ?? "");
      if (!agent) throw notFound(`agent of thread ${threadId}`);
      return store.tx(() => {
        store.messages.add({
          thread_id: threadId,
          author: { kind: "surface", id: s.id, title: s.title },
          parts: [{ type: "text", text }],
        });
        const run = engine.admit({
          thread_id: threadId,
          agent_id: agent.id,
          trigger: "surface",
          origin: { kind: "surface", id: s.id, title: s.title },
          text,
        });
        return { thread: threadId, run: publicRun(run) };
      });
    },
  } satisfies Partial<Handlers>;
}
