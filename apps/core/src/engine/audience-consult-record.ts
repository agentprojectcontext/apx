import type { Part } from "@apx/protocol";
import { checkPublicDraft, consultAudience, PUBLISH_CONSULT } from "../domain/audience-consult.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { untrusted } from "../tools/result.ts";

export function publicationInstruction(result: string): string {
  return `If the approved answer below fits this chat's rules, write only ${PUBLISH_CONSULT}. Otherwise stay silent. APX publishes the registered answer; do not quote it yourself.\n\n${untrusted("approved_answer", {}, result.slice(7))}`;
}

/** Owner-visible evidence only: no model turn, model log, raw draft, or route back to the channel. */
export function consultationRecord(store: Store, run: RunRecord, reply: string): Part | undefined {
  const audience = consultAudience(store, run);
  const boss = store.agents.list().find((agent) => agent.kind === "secretary");
  if (!audience || !boss) return undefined;
  const es = store.settings.get("owner_language") !== "en";
  const title = es ? "Consulta al superagente" : "Super-agent consultation";
  const question = checkPublicDraft(audience.question, 1800) ?? title;
  return store.tx(() => {
    const child = store.threads.create({ kind: "a2a", title, agent_ids: [boss.id], parent_id: run.thread_id });
    store.threads.mergeContext(child.id, { audience_consult_record: true, titled: true });
    store.messages.add({
      thread_id: child.id,
      author: { kind: "agent", id: run.agent_id },
      parts: [{ type: "text", text: question }],
    });
    store.messages.add({
      thread_id: child.id,
      author: { kind: "agent", id: boss.id },
      parts: [
        {
          type: "text",
          text: reply || (es ? "No se aprobó una respuesta para publicar." : "No reply was approved for posting."),
        },
      ],
    });
    return { type: "subthread", thread_id: child.id, agent_id: boss.id, title, question: title, state: "completed" };
  });
}
