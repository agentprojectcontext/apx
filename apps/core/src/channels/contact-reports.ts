import { channelKindRules } from "@apx/protocol";
import { createMailReporter } from "./mail-notices.ts";
import { buttonId, shown } from "./notices.ts";
import { channelTexts } from "./texts.ts";
import type { ChannelConfig } from "./types.ts";

/** Reports are bounded per person; Email adds its existing importance check. */
export function createContactReporter(deps: Parameters<typeof createMailReporter>[0]) {
  const reports = new Map<string, number[]>();
  const reportMail = createMailReporter(deps);
  function report(
    cfg: ChannelConfig,
    person: { id: string; name: string },
    senderId: string,
    said: string,
    threadId: string,
    messageId: string,
  ): void {
    const at = Date.now();
    const times = (reports.get(person.id) ?? []).filter((x) => at - x < 3_600_000);
    if (times.length >= 10) return;
    reports.set(person.id, [...times, at]);
    if (channelKindRules(cfg.type).reports === "important") {
      void reportMail(cfg, person, senderId, said, threadId, messageId);
      return;
    }
    const t = channelTexts(deps.store);
    const text = t.wroteFirst(shown(cfg, person.name, senderId), cfg.label, said.slice(0, 300));
    const buttons = [
      { id: buttonId.review(person.id, "answer"), label: t.answer },
      { id: buttonId.review(person.id, "ignore"), label: t.ignore },
    ];
    deps.tell({ text, buttons }, { title: person.name, thread_id: threadId }, "pairing");
  }
  return { report, reportMail };
}
