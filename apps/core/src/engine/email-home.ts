import { receivedMail } from "@apx/protocol/email-block";
import { waitsForHours } from "../channels/held.ts";
import { firstLine, onMailList } from "../domain/mail-preview.ts";
import { quietNow } from "../domain/notices.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { untrusted } from "../tools/result.ts";
import type { BackgroundCheck } from "./background.ts";
import type { AdmitFn } from "./engine.ts";

/** References wait through quiet hours; admission and consumption share a transaction. */
export function emailHomeCheck(deps: { store: Store; admit: AdmitFn }): BackgroundCheck {
  const { store } = deps;
  return {
    id: "email-home",
    everyMs: 60_000,
    run(at) {
      if (!store.settings.read("email_home_pending").length || quietNow(store, at)) return;
      const boss = store.agents.list().find((a) => a.kind === "secretary");
      if (!boss || !store.threads.get(HOME_THREAD_ID)) return;
      store.tx(() => {
        const pending = store.settings.read("email_home_pending");
        const channels = store.settings.read("channels");
        const keep: typeof pending = [];
        let selected = 0;
        const mail = pending.flatMap((p) => {
          const cfg = channels.find((c) => c.id === p.channel);
          const person = store.persons.get(p.person);
          const message = store.messages.get(p.message);
          if (
            cfg?.type !== "email" ||
            !cfg.enabled ||
            cfg.quiet ||
            !cfg.email?.home_notices ||
            onMailList(cfg.email.blocked, p.sender) ||
            (cfg.email.allowed.length > 0 && !onMailList(cfg.email.allowed, p.sender)) ||
            !person ||
            person.role === "blocked" ||
            (person.muted && !person.unreviewed) ||
            !message
          )
            return [];
          if (waitsForHours(store, cfg, person, at) || selected >= 20) {
            keep.push(p);
            return [];
          }
          selected++;
          const said = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
          const { subject, body } = receivedMail(said);
          return [{ account: cfg.label, from: person.name, subject: subject.slice(0, 120), snippet: firstLine(body) }];
        });
        if (mail.length)
          deps.admit({
            thread_id: HOME_THREAD_ID,
            agent_id: boss.id,
            trigger: "system",
            origin: { kind: "mail", source: "email", count: mail.length },
            reply_to: null,
            text: untrusted("emails", { count: String(mail.length) }, mail.map((m) => JSON.stringify(m)).join("\n")),
          });
        store.settings.write("email_home_pending", keep);
      });
    },
  };
}
