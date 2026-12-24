import type { Agent, ChannelLine } from "@apx/protocol";
import { channelKindRules, NEW_ACCOUNT, nextName } from "@apx/protocol/client";
import { AgentAvatar, Icons, PickRow, SegmentedControl, SettingRow } from "@apx/ui";
import { useMemo } from "react";
import { servingAgents } from "../../common/pickers/agents.ts";
import { blobOf } from "../../data/identity.ts";
import { data, useData } from "../../data/state.ts";
import { type MessageKey, t as say, useT } from "../../i18n/index.ts";
import { type ChannelKind, isRoomsKind } from "../kinds.ts";
import { Personality } from "./Personality.tsx";

/** The last answers of a new channel: who answers people, whose the account is, and how a new agent is with them. */
export type Answer = { line: ChannelLine; manner: string } & (
  | { kind: "new"; name: string }
  | { kind: "agent"; agent: string }
  | { kind: "nobody" }
);

/** The new agent's name, the first one free ("Reception 2"). */
const freeName = (agents: readonly Agent[]) =>
  nextName(
    say("new.agentName"),
    agents.map((a) => a.name),
  );

/** What is chosen when the question opens. */
export function FIRST_ANSWER(kind: ChannelKind): Answer {
  const { line } = channelKindRules(kind);
  if (line === "owner") return { kind: "nobody", line: "personal", manner: "" };
  return { kind: NEW_ACCOUNT.answers, name: freeName(Object.values(data.get().agents)), line, manner: "" };
}

/** "This number is…", in the app's word for the account. */
const lineKey = (kind: ChannelKind): MessageKey =>
  ["whatsapp", "signal", "sms"].includes(kind)
    ? "new.line.number"
    : kind === "email"
      ? "new.line.mailbox"
      : isRoomsKind(kind) || ["slack", "matrix", "mattermost"].includes(kind)
        ? "new.line.bot"
        : "new.line.account";

export function WhoAnswers({
  kind,
  answer,
  onChange,
}: {
  kind: ChannelKind;
  answer: Answer;
  onChange(a: Answer): void;
}) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const have = useMemo<Agent[]>(() => servingAgents(Object.values(agents)), [agents]);
  const name = useMemo(() => freeName(Object.values(agents)), [agents]);
  const { line, manner } = answer;
  const mark = <Icons.Check size={16} />;
  if (channelKindRules(kind).line === "owner")
    return <PickRow selected title={t("simple.nobody")} leading={<Icons.UserRound size={18} />} trailing={mark} />;
  const alone = answer.kind === "nobody";
  // Only on WhatsApp the account may be the owner's own phone, which matters though nobody else is answered.
  const asksLine = !alone || kind === "whatsapp";
  return (
    <div className="chnew__who">
      <fieldset className="chnew__list" aria-label={t("new.who")}>
        <PickRow
          title={name}
          description={t("new.agentHint")}
          leading={<Icons.Plus size={18} />}
          selected={answer.kind === "new"}
          trailing={answer.kind === "new" && mark}
          onClick={() => onChange({ kind: "new", name, line, manner })}
        />
        {have.map((a) => (
          <PickRow
            key={a.id}
            title={a.name}
            description={t("new.have")}
            leading={<AgentAvatar name={a.name} blob={blobOf(a)} size={24} animated={false} />}
            selected={answer.kind === "agent" && answer.agent === a.id}
            trailing={answer.kind === "agent" && answer.agent === a.id && mark}
            onClick={() => onChange({ kind: "agent", agent: a.id, line, manner })}
          />
        ))}
        <PickRow
          title={t("new.nobody")}
          description={t("new.nobodyHint")}
          leading={<Icons.UserRound size={18} />}
          selected={alone}
          trailing={alone && mark}
          onClick={() => onChange({ kind: "nobody", line, manner })}
        />
      </fieldset>
      {answer.kind === "new" && <Personality value={manner} onChange={(m) => onChange({ ...answer, manner: m })} />}
      {asksLine && (
        <SettingRow
          title={t(lineKey(kind))}
          description={t(
            alone ? "new.line.nobodyHint" : line === "business" ? "new.line.businessHint" : "new.line.personalHint",
            { n: NEW_ACCOUNT.business.limits.per_contact_hour },
          )}
        >
          <SegmentedControl
            size="sm"
            label={t(lineKey(kind))}
            value={line}
            onValueChange={(v) => onChange({ ...answer, line: v === "personal" ? "personal" : "business" })}
            options={[
              { value: "business", label: t("new.line.business") },
              { value: "personal", label: t("new.line.personal") },
            ]}
          />
        </SettingRow>
      )}
    </div>
  );
}
