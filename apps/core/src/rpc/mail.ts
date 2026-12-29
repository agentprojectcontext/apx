// The owner sends a draft an agent wrote in a chat, from its email card: through their Gmail or a mailbox channel.
// Their click is the decision, so nothing asks again; a draft's key is kept so the same card never sends twice.
import { type MailRoute, MailSignature } from "@apx/protocol";
import type { Channels } from "../channels/manager.ts";
import { signatureFor } from "../domain/email-signature-settings.ts";
import type { Store } from "../domain/store.ts";
import { badRequest, conflict, errorMessage } from "../errors.ts";
import { gmailApi } from "../integrations/gmail.ts";
import type { Google } from "../integrations/google.ts";
import type { Handlers } from "./router.ts";

export function mailHandlers(store: Store, google: Google, channels: Pick<Channels, "mailboxes" | "compose">) {
  // Keep large HTML out of the list read on every duplicate-send check. Only fetch requested receipts.
  const signatureKey = (key: string) => `mail_signature:${key}`;
  function savedSignature(key: string) {
    const raw = store.settings.get(signatureKey(key));
    if (!raw) return undefined;
    try {
      return MailSignature.safeParse(JSON.parse(raw)).data;
    } catch {
      return undefined;
    }
  }
  const pending = new Set<string>();
  const routes = (): MailRoute[] => [
    ...(google.connected("gmail")
      ? [{ kind: "gmail" as const, id: "gmail", label: "Gmail", address: google.account("gmail") }]
      : []),
    ...channels.mailboxes().map((m) => ({ kind: "channel" as const, ...m })),
  ];
  return {
    "mail.routes": ({ sent, preview }) => {
      const asked = new Set(sent);
      const available = routes();
      const records = store.settings.read("mail_sent").filter((s) => asked.has(s.key));
      if (preview && (!asked.size || records.length < asked.size)) {
        for (const route of available) {
          const signature =
            route.kind === "gmail" ? google.emailSignature() : signatureFor(store, "smtp", route.id, route.address);
          if (signature) route.signature = { text: signature.text, html: signature.html };
        }
      }
      return {
        routes: available,
        sent: records.map((s) => (preview && !s.discarded ? { ...s, signature: savedSignature(s.key) } : s)),
      };
    },
    "mail.discard": ({ key }) => {
      const records = store.settings.read("mail_sent");
      const existing = records.find((s) => s.key === key);
      if (existing) return existing;
      if (pending.has(key)) throw conflict("Send in progress");
      const done = { key, at: new Date().toISOString(), via: "", discarded: true as const };
      store.settings.write("mail_sent", [done, ...records]);
      return done;
    },
    "mail.send": async ({ route, key, to, cc, subject, body }) => {
      const closed = store.settings.read("mail_sent").find((s) => s.key === key);
      if (closed) throw conflict(closed.discarded ? "This card was discarded" : "This email was already sent");
      if (pending.has(key)) throw conflict("Send in progress");
      const via = routes().find((r) => r.kind === route.kind && r.id === route.id);
      if (!via) throw badRequest("That way of sending is not connected now");
      pending.add(key);
      let signature: MailRoute["signature"];
      try {
        const mail = { to, cc, subject, body };
        const receipt = via.kind === "gmail" ? await gmailApi(google).send(mail) : await channels.compose(via.id, mail);
        signature = receipt.signature;
      } catch (err) {
        throw badRequest(`The email was not sent: ${errorMessage(err, 200)}`);
      } finally {
        pending.delete(key);
      }
      const done = { key, at: new Date().toISOString(), via: via.address ?? via.label };
      store.tx(() => {
        store.settings.write("mail_sent", [done, ...store.settings.read("mail_sent")]);
        if (signature) store.settings.set(signatureKey(key), JSON.stringify(signature));
      });
      return { ...done, signature };
    },
  } satisfies Pick<Handlers, "mail.routes" | "mail.send" | "mail.discard">;
}
