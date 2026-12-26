// What the owner sets for one person: the same fields on the card beside their chat and in the account's list.
import type { ChannelInfo, Person } from "@apx/protocol";
import { Button, Icons, Input, SegmentedControl, Select, Switch, Textarea } from "@apx/ui";
import { useState } from "react";
import { About } from "../common/About.tsx";
import { AgentSelect } from "../common/pickers/AgentSelect.tsx";
import { useChannels } from "../data/channels.ts";
import { setPrefs } from "../data/prefs.ts";
import { useShownAgents } from "../data/state.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { AnswererDialog } from "./account/AnswererDialog.tsx";
import { putBack, useChanged } from "./account/answerer.ts";
import { CardField } from "./ChatCard.tsx";
import { ContactTools } from "./ContactTools.tsx";
import type { ContactDraftForm } from "./contactDraft.ts";
import { hoursText } from "./hoursText.ts";
import { RELATION_KEY, RELATIONS } from "./people.ts";
import { neverRead } from "./personWrites.ts";

type Props = {
  person: Person;
  /** The account they are looked at from: who answers them and when, unless something is set for them. */
  channel: ChannelInfo;
  form: ContactDraftForm;
};

export function ContactFields({
  person,
  channel,
  form,
  advanced,
  onAccount,
}: Props & {
  advanced: boolean;
  /** Opens the account's settings, where its hours are. */
  onAccount(): void;
}) {
  const t = useT();
  const { d, set } = form;
  return (
    <>
      <div className={advanced ? "chan__pair" : undefined}>
        <CardField label={t("ch.name")}>
          <Input aria-label={t("ch.name")} value={d.name} onChange={(e) => set({ name: e.currentTarget.value })} />
        </CardField>
        {advanced && (
          <CardField label={t("ch.nickname")}>
            <Input
              aria-label={t("ch.nickname")}
              value={d.nickname}
              onChange={(e) => set({ nickname: e.currentTarget.value })}
            />
          </CardField>
        )}
      </div>
      {advanced && (
        <CardField label={t("ch.relation")} help={<About what={t("ch.relation")}>{t("card.relation.help")}</About>}>
          <Select
            size="sm"
            label={t("ch.relation")}
            placeholder={t("ch.relation.none")}
            value={d.relation ?? ""}
            onValueChange={(v) => set({ relation: RELATIONS.find((r) => r === v) ?? null })}
            options={[
              { value: "", label: t("ch.relation.none") },
              ...RELATIONS.map((r) => ({ value: r, label: t(RELATION_KEY[r]) })),
            ]}
          />
        </CardField>
      )}
      <CardField
        label={t("card.how")}
        help={
          <About
            what={t("card.how")}
            items={(["alone", "show", "none"] as const).map((k) => ({
              term: t(`card.how.${k}`),
              text: t(`card.how.${k}Hint`),
            }))}
          />
        }
      >
        <SegmentedControl
          size="sm"
          label={t("card.how")}
          value={d.how}
          onValueChange={(v) => set({ how: v === "show" || v === "none" ? v : "alone" })}
          options={(["alone", "show", "none"] as const).map((value) => ({ value, label: t(`card.how.${value}`) }))}
        />
      </CardField>
      {d.how !== "none" && <When person={person} channel={channel} form={form} onAccount={onAccount} />}
      <Answerer person={person} channel={channel} form={form} />
      <CardField label={t("card.knows")} help={<About what={t("card.knows")}>{t("card.knowsHint")}</About>}>
        <Textarea
          aria-label={t("card.knows")}
          rows={advanced ? 3 : 4}
          placeholder={t("ch.who.placeholder")}
          value={d.note}
          onChange={(e) => set({ note: e.currentTarget.value })}
        />
      </CardField>
      {advanced ? (
        <>
          <CardField label={t("ch.rules")} help={<About what={t("ch.rules")}>{t("card.rules.help")}</About>}>
            <Textarea
              aria-label={t("ch.rules")}
              rows={2}
              placeholder={t("ch.rules.placeholder")}
              value={d.rules}
              onChange={(e) => set({ rules: e.currentTarget.value })}
            />
          </CardField>
          <ProjectReading person={person} form={form} />
          <OwnRights person={person} channel={channel} form={form} />
          {channel.type === "email" && <NeverRead person={person} account={channel.id} />}
          <ContactTools person={person} />
        </>
      ) : (
        <More person={person} channel={channel} form={form} />
      )}
    </>
  );
}

/** The same question the account asks, for this person: in the account's hours, or always. */
function When({ person, channel, form, onAccount }: Props & { onAccount(): void }) {
  const t = useT();
  const { hours, contacts } = channel;
  const account = contacts?.any_hour === true;
  const always = form.right("any_hour") ?? account;
  return (
    <CardField label={t("when.person")} help={<About what={t("when.person")}>{t("when.help")}</About>}>
      {hours && (
        <SegmentedControl
          size="sm"
          label={t("when.person")}
          value={always ? "always" : "hours"}
          // What the account already does is left to the account, so changing it there reaches them.
          onValueChange={(v) => {
            const on = v === "always";
            const saved = person.perms.any_hour;
            form.set({ perms: { any_hour: saved === on ? saved : on === account ? null : on } });
          }}
          options={[
            { value: "hours", label: t("when.person.hours") },
            { value: "always", label: t("when.always") },
          ]}
        />
      )}
      <span className="chan__line">
        {hours ? hoursText(hours, t) : t("when.person.account")}
        <Button size="sm" variant="link" onClick={onAccount}>
          {t("simple.change")}
        </Button>
      </span>
    </CardField>
  );
}

/** Who answers them: whoever answers the account, or an agent of their own; one can be made for them right here. */
function Answerer({ person, channel, form }: Props) {
  const t = useT();
  const agents = useShownAgents();
  const changed = useChanged(channel.id);
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { d, accountAgent } = form;
  const account = accountAgent?.name ?? "";
  const back = changed?.people.includes(person.id) && changed.agent === d.agent_id ? changed : undefined;
  return (
    <CardField label={t("card.agent")} help={<About what={t("card.agent")}>{t("card.agent.help")}</About>}>
      <AgentSelect
        size="sm"
        channel="both"
        label={t("ch.answers.pick", { name: person.name })}
        none={t("card.agent.account", { agent: account })}
        value={d.agent_id}
        keep={person.agent_id}
        onChange={form.selectAgent}
        footer={(close) => (
          <Button
            size="sm"
            variant="ghost"
            leadingIcon={<Icons.Plus size={14} />}
            onClick={() => {
              close();
              setMaking(true);
            }}
          >
            {t("card.agent.new", { name: person.name })}
          </Button>
        )}
      />
      {back && (
        <span className="chan__line">
          {t("card.agent.now", { agent: agents[back.agent]?.name ?? "" })}
          <Button
            size="sm"
            variant="link"
            loading={busy}
            onClick={() => {
              setBusy(true);
              void putBack(channel.id, back).then(() => setBusy(false));
            }}
          >
            {t("who.undo")}
          </Button>
        </span>
      )}
      {making && (
        <AnswererDialog
          channel={channel}
          current={undefined}
          person={person}
          onClose={() => setMaking(false)}
          onDone={() => {
            setMaking(false);
            form.agentKept();
          }}
        />
      )}
    </CardField>
  );
}

/** Whether the agent of their own may read its project when it answers them; only with an agent that has one. */
function ProjectReading({ person, form }: Pick<Props, "person" | "form">) {
  const t = useT();
  const { agent, project } = form;
  const usable = Boolean(agent && project?.present);
  if (!usable) return null;
  const title = t("card.project", { project: project?.name ?? "" });
  return (
    <CardField
      label={t("card.project.title")}
      help={
        <About what={t("card.project.title")}>
          {t("card.project.help", { agent: agent?.name ?? "", project: project?.name ?? "" })}
        </About>
      }
      {...(person.perms.project_reading && form.d.agent_id !== person.agent_id
        ? { hint: t("card.project.reset") }
        : {})}
    >
      <Switch
        size="sm"
        label={title}
        checked={form.right("project_reading") === true}
        onCheckedChange={(on) => form.set({ perms: { project_reading: on } })}
      />
    </CardField>
  );
}

const OWN = ["requests", "appointments", "notes"] as const;
/** What a right set lets their chat do, in the words of this screen. */
const rightText = (k: (typeof OWN)[number], v: string | boolean | undefined): MessageKey =>
  k === "appointments"
    ? `card.own.appointments.${v === "book" ? "book" : v === "note" ? "note" : "off"}`
    : `card.own.${k}.${v === true ? "on" : "off"}`;
const same = (k: (typeof OWN)[number], a: string | boolean | undefined, b: string | boolean | undefined) =>
  rightText(k, a) === rightText(k, b);
/** What was set for this person and is not what the account does. */
const ownRights = (person: Person, channel: ChannelInfo) =>
  OWN.filter((k) => person.perms[k] !== undefined && !same(k, person.perms[k], channel.contacts?.[k]));

/** What was set for this person alone, each with the way back to what the account does; nothing when there is none. */
function OwnRights({ person, channel, form }: Props) {
  const t = useT();
  const own = ownRights(person, channel);
  if (!own.length) return null;
  return (
    <CardField label={t("card.own")} help={<About what={t("card.own")}>{t("card.own.help")}</About>}>
      <ul className="chan__own">
        {own.map((k) => {
          const left = form.right(k) === undefined;
          return (
            <li key={k}>
              <span>
                {t(rightText(k, left ? channel.contacts?.[k] : person.perms[k]))}
                {left && <small>{t("card.own.left")}</small>}
              </span>
              <Button
                size="sm"
                variant="link"
                onClick={() => form.set({ perms: { [k]: left ? person.perms[k] : null } })}
              >
                {t(left ? "who.undo" : "card.own.account")}
              </Button>
            </li>
          );
        })}
      </ul>
    </CardField>
  );
}

/** In the simple view, what else is set for them, with the way to it. */
function More({ person, channel, form }: Props) {
  const t = useT();
  const more = [
    person.rules?.trim() && t("card.note.rules"),
    (ownRights(person, channel).length > 0 || form.right("project_reading")) && t("card.note.perms"),
  ].filter(Boolean);
  if (!more.length) return null;
  return (
    <p className="pform__hint">
      {more.join(" ")}{" "}
      <Button size="sm" variant="link" onClick={() => setPrefs({ channelView: "advanced" })}>
        {t("simple.see")}
      </Button>
    </p>
  );
}

/**
 * On an email account: stop reading this sender, or everyone at their domain (a service's notices), each a switch.
 * Turning one off reads them again.
 */
function NeverRead({ person, account }: { person: Person; account: string }) {
  const t = useT();
  const list = useChannels((s) => s.channels.find((c) => c.id === account)?.email?.blocked);
  const [mine, setMine] = useState<{ address?: boolean; domain?: boolean }>({});
  const address = person.addresses.find((a) => a.channel === account)?.external_id ?? "";
  const domain = address.split("@")[1];
  if (!address || person.role === "owner") return null;
  const on = {
    address: mine.address ?? Boolean(list?.includes(address)),
    domain: mine.domain ?? Boolean(domain && list?.includes(`@${domain}`)),
  };
  const flip = async (scope: "address" | "domain", value: boolean) => {
    setMine((m) => ({ ...m, [scope]: value }));
    await neverRead(person.id, account, scope, !value);
    setMine((m) => ({ ...m, [scope]: undefined }));
  };
  return (
    <CardField label={t("ch.neverRead")} help={<About what={t("ch.neverRead")}>{t("ch.neverReadHint")}</About>}>
      <div className="chan__switches">
        {domain && (
          <Switch
            size="sm"
            label={t("ch.neverReadDomain", { domain })}
            checked={on.domain}
            onCheckedChange={(v) => void flip("domain", v)}
          />
        )}
        {/* The whole domain already covers this address: it reads as skipped and is settled up there. */}
        <Switch
          size="sm"
          label={address}
          checked={on.domain || on.address}
          disabled={on.domain}
          onCheckedChange={(v) => void flip("address", v)}
        />
      </div>
    </CardField>
  );
}
