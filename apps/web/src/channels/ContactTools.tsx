import "../styles/others.css";
import type { AttentionEntry, Person, Result } from "@apx/protocol";
import { Badge, Icons, Input } from "@apx/ui";
import { useCallback, useEffect, useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { type MessageKey, useLanguage, usePack, useT } from "../i18n/index.ts";
import { CardField } from "./ChatCard.tsx";

const SHOWN = 5;
const STATE: Partial<Record<AttentionEntry["state"], { label: MessageKey; tone: "warning" | "neutral" }>> = {
  waiting: { label: "others.state.waiting", tone: "warning" },
  running: { label: "others.state.running", tone: "neutral" },
  failed: { label: "others.state.failed", tone: "neutral" },
  declined: { label: "others.state.declined", tone: "neutral" },
};

/**
 * On a contact's card, what the agents did for them with the owner's services, and the number those know them by. Each
 * shows only when there is something of it.
 */
export function ContactTools({ person }: { person: Person }) {
  const pack = usePack("others");
  const t = useT();
  const lang = useLanguage();
  const [code, setCode] = useState<Result<"contacts.code">>();
  const [text, setText] = useState("");
  const [entries, setEntries] = useState<AttentionEntry[]>([]);
  const keep = useCallback((r: Result<"contacts.code">) => {
    setCode(r);
    setText(r.code);
  }, []);
  useEffect(() => {
    let current = true;
    client
      .call("contacts.code", { person: person.id })
      .then((r) => current && keep(r))
      .catch(() => {});
    client
      .call("attention.log", { person: person.id, limit: SHOWN })
      .then((r) => current && setEntries(r.entries))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [person.id, keep]);
  if (!pack || !code) return null;
  const save = async (again = false) => {
    if (!again && text.trim() === code.code) return;
    try {
      keep(await client.call("contacts.code.set", { person: person.id, code: text.trim() }));
    } catch (e) {
      notify(t("error.save", { error: e instanceof Error ? e.message : String(e) }));
    }
  };
  const when = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <>
      {(code.services.length > 0 || code.code) && (
        <CardField
          label={t("others.code")}
          hint={
            code.left_out.length
              ? t("others.codeLeftOut", { accounts: code.left_out.join(", ") })
              : code.services.length
                ? t("others.codeFor", { services: code.services.join(", ") })
                : undefined
          }
        >
          <Input
            aria-label={t("others.code")}
            maxLength={120}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            onBlur={() => void save()}
            onKeyDown={(e) => e.key === "Enter" && void save(true)}
          />
        </CardField>
      )}
      {entries.length > 0 && (
        <CardField label={t("others.did")}>
          <ul className="others__log">
            {entries.map((e) => {
              const state = STATE[e.state];
              return (
                <li key={e.id} className="others__logrow">
                  {e.reads ? <Icons.Search size={14} aria-hidden /> : <Icons.Pencil size={14} aria-hidden />}
                  <span className="others__logtext">
                    <span>{e.title}</span>
                    <span className="others__logdetail">
                      {[e.detail, when.format(new Date(e.at))].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {state && <Badge tone={state.tone}>{t(state.label)}</Badge>}
                </li>
              );
            })}
          </ul>
        </CardField>
      )}
    </>
  );
}
