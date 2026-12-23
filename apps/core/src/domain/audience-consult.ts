import { supportsAudienceConsult } from "@apx/protocol";
import type { Presentation } from "./channels.ts";
import { answersOthers } from "./others.ts";
import type { RunRecord } from "./runs.ts";
import type { Store } from "./store.ts";

export const AUDIENCE_CONSULT = "consult_for_this_chat";
export const PUBLISH_CONSULT = "PUBLISH_CONSULT";

/** Only the original admitted, sealed channel turn can consult. The model supplies no identity or destination. */
export function consultAudience(store: Store, run: RunRecord) {
  const o = run.input?.origin;
  const to = run.input?.reply_to;
  const thread = store.threads.get(run.thread_id);
  if (
    run.trigger !== "channel" ||
    o?.kind !== "channel" ||
    !to ||
    !thread ||
    thread.kind !== "channel" ||
    run.input?.resume_of ||
    run.input?.retry_of ||
    thread.agent_ids[0] !== run.agent_id ||
    to.channel !== o.channel ||
    to.conversation !== o.conversation ||
    thread.channel?.id !== o.channel ||
    thread.channel?.conversation !== o.conversation
  )
    return undefined;
  const cfg = store.settings.read("channels").find((c) => c.id === o.channel);
  if (!cfg?.enabled || cfg.audience_consult === false || !supportsAudienceConsult(cfg.type)) return undefined;
  if (!o.source_message) return undefined;
  const source = store.channels.inbox.get(o.channel, o.source_message)?.payload;
  if (
    !source ||
    source.conversation !== o.conversation ||
    !source.text ||
    source.files?.length ||
    source.voice ||
    source.action
  )
    return undefined;
  const person = store.persons.byAddress(o.channel, source.sender.id);
  if (
    person?.role === "blocked" ||
    person?.perms.audience_consult === false ||
    (person?.id ?? `${cfg.type}:${source.sender.id}`) !== o.person_id ||
    (o.role === "owner" && person?.role !== "owner")
  )
    return undefined;
  const room = store.threads.context(thread.id).room;
  if (room) {
    const entry = cfg.rooms?.rooms.find((r) => r.id === o.conversation);
    if (
      !entry ||
      source.private ||
      !source.room ||
      to.message !== (source.ref ?? source.external_id) ||
      cfg.rooms?.off ||
      entry.mode === "read" ||
      (!entry.agent_id ? false : entry.agent_id !== run.agent_id) ||
      (cfg.self_owner && cfg.rooms?.as_owner !== true) ||
      (o.role !== "owner" && !answersOthers(store, cfg.owner_only || cfg.rooms?.owner_only, entry.agent_id)) ||
      entry.audience_consult === false ||
      (entry.audience_consult !== true && cfg.audience_consult !== true)
    )
      return undefined;
  } else {
    if (
      !source.private ||
      source.room ||
      o.role !== "contact" ||
      thread.channel.person_id !== o.person_id ||
      person?.role !== "contact" ||
      person.muted ||
      person.supervised ||
      !answersOthers(store, cfg.owner_only, person.agent_id) ||
      (person.perms.audience_consult !== true && cfg.audience_consult !== true)
    )
      return undefined;
  }
  return { to, room: Boolean(room), question: source.text, replyTo: source.ref ?? source.external_id };
}

/** Only a direct invocation in the admitted room message can start a consultation before the model. */
export function requestedRoomConsult(store: Store, run: RunRecord): "public_answer" | "usage" | undefined {
  const audience = consultAudience(store, run);
  if (!audience?.room) return undefined;
  const words = audience.question.trimStart().normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  if (!/^(?:(?:ask|consult) (?:the )?super[- ]?agent|consult(?:a|ale|ar) (?:al|con el) super[- ]?agente)\b/.test(words))
    return undefined;
  return asksForThisReplyUsage(words) ? "usage" : "public_answer";
}

/** A model choosing the usage tool does not authorize substituting a different turn's measurement. */
export function asksForThisReplyUsage(question: string): boolean {
  const words = question.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return (
    /\b(?:tokens?|usage|uso|consumo)\b/.test(words) &&
    /\b(?:this (?:very |same )?(?:reply|response|answer|turn)|(?:esta (?:misma )?(?:respuesta|contestacion)|este (?:mismo )?turno))\b/.test(
      words,
    ) &&
    !/\b(?:(?:other|previous|all)\s+(?:chats?|turns?|replies|responses|accounts?|conversations?)|(?:otr[oa]s?|anteriores|tod[oa]s?)\s+(?:chats?|turnos?|respuestas?|cuentas?|conversaciones?))\b/.test(
      words,
    )
  );
}

export function consultStep(store: Store, runId: string) {
  return store.runs.steps(runId).find((step) => step.tool === AUDIENCE_CONSULT);
}

export function consultText(store: Store, run: RunRecord): string | undefined {
  const audience = consultAudience(store, run);
  const step = audience && consultStep(store, run.id);
  if (!audience || step?.state !== "ok" || !step.result) return undefined;
  const es = store.settings.get("owner_language") !== "en";
  const u = run.harness === "native" && run.usage;
  if (step.args.kind === "usage" && step.result === "usage") {
    if (
      !audience.room ||
      !asksForThisReplyUsage(audience.question) ||
      !u ||
      ![u.input, u.output].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return undefined;
    return es
      ? `Uso registrado para esta respuesta: ${u.input} tokens de entrada y ${u.output} de salida.`
      : `Recorded usage for this reply: ${u.input} input tokens and ${u.output} output tokens.`;
  }
  if (step.args.kind === "public_answer" && step.result.startsWith("reply:\n"))
    return checkPublicDraft(step.result.slice(7));
  return undefined;
}

export function consultReply(
  store: Store,
  run: RunRecord,
): { channel: string; conversation: string; body: Presentation } | undefined {
  const audience = consultAudience(store, run);
  if (run.state !== "completed" || run.end_reason !== "normal" || !audience || !run.message_id) return undefined;
  const text = consultText(store, run);
  const final = store.messages.get(run.message_id)?.parts.findLast((p) => p.type === "text");
  if (!text || final?.text !== text) return undefined;
  return {
    channel: audience.to.channel,
    conversation: audience.to.conversation,
    body: {
      text,
      reply_to: audience.replyTo,
      audience_consult: run.id,
    },
  };
}

/** Reject contact details, mentions, links and credentials rather than publishing a changed draft. */
export function checkPublicDraft(draft: string, max = 1200): string | undefined {
  const text = draft.trim();
  if (
    !text ||
    text.length > max ||
    /[\p{C}]/u.test(text.replace(/[\n\t]/g, "")) ||
    /@|https?:|www\.|(?:\d[ .()+-]*){7}|PRIVATE KEY|(?:sk|pk|rk)[-_][\w-]{12,}|\b(?:ghp|gho|ghs|github_pat|xox[abprs]|glpat|AKIA)[-_\w]{10,}|[\w+=]{32,}|(?:~|\/(?:Users|home|Volumes|private))\//i.test(
      text,
    )
  )
    return undefined;
  return text;
}
