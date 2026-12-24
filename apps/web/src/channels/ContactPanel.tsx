import type { ChannelInfo, Person } from "@apx/protocol";
import { Button, Icons, Input, SegmentedControl, Select, Switch, Textarea, Tooltip } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { AgentSelect } from "../common/pickers/AgentSelect.tsx";
import { saveContact, useChannels } from "../data/channels.ts";
import { notify } from "../data/notices.ts";
import { setPrefs } from "../data/prefs.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { type MessageKey, usePack, useT } from "../i18n/index.ts";
import { AdvancedSwitch, useAdvancedView } from "./AdvancedSwitch.tsx";
import { APPOINTMENT_LABEL, APPOINTMENT_MODES } from "./appointments.ts";
import { CardField, ChatCard } from "./ChatCard.tsx";
import { ContactTools } from "./ContactTools.tsx";
import { PersonAvatar } from "./PersonAvatar.tsx";
import { initials, RELATION_KEY, RELATIONS } from "./people.ts";
import { claimAddress, neverRead, setPersonRole } from "./personWrites.ts";
import { ownerOn } from "./StartRows.tsx";

/** The rights a contact's card sets, in the order it shows them. */
const RIGHTS = ["appointments", "requests", "notes", "any_hour"] as const;
const SAVED_RIGHTS = [...RIGHTS, "project_reading"] as const;
type Right = (typeof RIGHTS)[number];
const RIGHT_LABEL: Record<Right, MessageKey> = {
  appointments: "ch.perm.appointments",
  requests: "ch.perm.requests",
  notes: "ch.perm.notes",
  any_hour: "ch.anyHour",
};
const RIGHT_HINT: Record<Right, MessageKey> = {
  appointments: "ch.perm.appointmentsHint",
  requests: "ch.perm.requestsHint",
  notes: "ch.perm.notesHint",
  any_hour: "ch.anyHourHint",
};

/**
 * A contact's card beside their chat: who they are on top, then name and nickname, how they relate to the owner, who
 * answers them (the account's contacts agent or one of their own), who they are and the rules for answering them (in
 * the owner's words), what their chat may do and whether they are answered past the account's
 * attention hours, and silencing.
 */
export function ContactPanel({
  person,
  channel,
  onClose,
}: {
  person: Person;
  /** The account this card is opened on: who answers them and what their rights follow when nothing is set. */
  channel: ChannelInfo;
  onClose(): void;
}) {
  const t = useT();
  const defaults = channel.contacts;
  const mailbox = channel.type === "email";
  const [d, setD] = useState({
    name: person.name,
    nickname: person.nickname ?? "",
    relation: person.relation,
    note: person.note ?? "",
    rules: person.rules ?? "",
    perms: person.perms,
    agent_id: person.agent_id,
    how: howOf(person),
  });
  const advanced = useAdvancedView();
  const [other, setOther] = useState(Boolean(person.agent_id));
  const accountAgent = useShownAgents()[channel.contacts_agent_id ?? channel.agent_id];
  const assignedAgent = useShownAgents()[d.agent_id ?? ""];
  const assignedProject = useData((s) => s.projects.find((p) => p.id === assignedAgent?.project_id));
  const projectAvailable = Boolean(assignedAgent && assignedProject?.present);
  const readingScope = `${d.agent_id ?? ""}|${assignedAgent?.project_id ?? ""}`;
  const liveReading = useRef({ scope: readingScope, right: person.perms.project_reading });
  useEffect(() => {
    const previous = liveReading.current;
    liveReading.current = { scope: readingScope, right: person.perms.project_reading };
    // An open draft must not restore a grant revoked elsewhere or carry it into another project.
    if (previous.scope !== readingScope || (previous.right === true && person.perms.project_reading !== true))
      setD((x) => (x.perms.project_reading === true ? { ...x, perms: { ...x.perms, project_reading: false } } : x));
  }, [readingScope, person.perms.project_reading]);
  const projectReadingHint = !d.agent_id
    ? t("ch.perm.projectReadingChoose")
    : !projectAvailable
      ? t("ch.perm.projectReadingUnavailable")
      : t("ch.perm.projectReadingHint", { agent: assignedAgent?.name ?? "", project: assignedProject?.name ?? "" });
  const selectAgent = (agent_id: string | undefined) =>
    setD((x) => ({
      ...x,
      agent_id,
      perms: x.agent_id === agent_id ? x.perms : { ...x.perms, project_reading: false },
    }));
  const [busy, setBusy] = useState(false);
  const dirty =
    d.name !== person.name ||
    d.nickname !== (person.nickname ?? "") ||
    d.relation !== person.relation ||
    d.note !== (person.note ?? "") ||
    d.rules !== (person.rules ?? "") ||
    d.agent_id !== person.agent_id ||
    (!advanced && d.how !== howOf(person)) ||
    SAVED_RIGHTS.some((k) => d.perms[k] !== person.perms[k]);
  const save = async () => {
    setBusy(true);
    // Only the rights changed go out; one set back to the account goes as null.
    const perms = Object.fromEntries(
      SAVED_RIGHTS.filter((k) => d.perms[k] !== person.perms[k]).map((k) => [k, d.perms[k] ?? null]),
    );
    const { how, ...card } = d;
    const ok = await saveContact(person.id, {
      ...card,
      // Among all the settings these two are switches of their own, which apply at once.
      ...(advanced || how === howOf(person) ? {} : HOW[how]),
      relation: d.relation ?? null,
      perms,
      agent_id: d.agent_id ?? null,
    });
    setBusy(false);
    if (ok) notify(t("ch.saved"), "info");
  };
  // Each right: as the account says (and what that is), or on or off for this person only. Appointments are a mode.
  const right = (k: Right) => {
    const own = d.perms[k];
    const modes = k === "appointments";
    const account = modes
      ? t(APPOINTMENT_LABEL[defaults?.appointments ?? "off"])
      : t(defaults?.[k] ? "ch.right.yes" : "ch.right.no");
    const choices = modes
      ? APPOINTMENT_MODES.map((m) => ({ value: m, label: t(APPOINTMENT_LABEL[m]) }))
      : [
          { value: "on", label: t("ch.right.yes") },
          { value: "off", label: t("ch.right.no") },
        ];
    const value = own === undefined ? "account" : typeof own === "string" ? own : own ? "on" : "off";
    return (
      <li key={k} className="chan__right">
        <span className="chan__rightlabel">
          {t(RIGHT_LABEL[k])}
          <span className="chan__righthint">{t(RIGHT_HINT[k])}</span>
        </span>
        <SegmentedControl
          size="sm"
          label={t(RIGHT_LABEL[k])}
          value={value}
          onValueChange={(v) =>
            setD((x) => {
              const perms = { ...x.perms };
              if (v === "account") delete perms[k];
              else if (k === "appointments") perms.appointments = APPOINTMENT_MODES.find((m) => m === v) ?? "off";
              else perms[k] = v === "on";
              return { ...x, perms };
            })
          }
          options={[{ value: "account", label: t("ch.right.account", { value: account }) }, ...choices]}
        />
      </li>
    );
  };

  return (
    <ChatCard
      title={t("ch.contact")}
      channel={channel}
      name={person.name}
      avatar={
        <PersonAvatar
          personId={person.id}
          name={person.name}
          className="chan__cardavatar"
          size={44}
          fallback={initials(person.name)}
        />
      }
      onClose={onClose}
      footer={
        <>
          <AdvancedSwitch on={advanced} />
          <span className="chan__spacer" />
          <Tooltip content={t("ch.saveHint")}>
            <Button size="sm" disabled={!dirty || !d.name.trim()} loading={busy} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          </Tooltip>
        </>
      }
    >
      {!advanced && (
        <SimpleContact
          person={person}
          name={d.name}
          how={d.how}
          note={d.note}
          agent={d.agent_id ? assignedAgent?.name : undefined}
          onChange={(patch) => setD((x) => ({ ...x, ...patch }))}
        />
      )}
      {advanced && (
        <>
          <div className="chan__pair">
            <CardField label={t("ch.name")}>
              <Input
                aria-label={t("ch.name")}
                value={d.name}
                onChange={(e) => setD({ ...d, name: e.currentTarget.value })}
              />
            </CardField>
            <CardField label={t("ch.nickname")}>
              <Input
                aria-label={t("ch.nickname")}
                value={d.nickname}
                onChange={(e) => setD({ ...d, nickname: e.currentTarget.value })}
              />
            </CardField>
          </div>
          <CardField label={t("ch.relation")} hint={t("ch.relation.hint")}>
            <Select
              size="sm"
              label={t("ch.relation")}
              placeholder={t("ch.relation.none")}
              value={d.relation ?? ""}
              onValueChange={(v) => setD({ ...d, relation: RELATIONS.find((r) => r === v) })}
              options={[
                { value: "", label: t("ch.relation.none") },
                ...RELATIONS.map((r) => ({ value: r, label: t(RELATION_KEY[r]) })),
              ]}
            />
          </CardField>
          <ContactSwitches person={person} mailbox={mailbox} />
          {mailbox && <NeverRead person={person} account={channel.id} />}
          <CardField
            label={t("ch.answers")}
            hint={other ? t("ch.answers.otherHint", { name: person.name }) : undefined}
          >
            <SegmentedControl
              size="sm"
              className="chan__answers"
              label={t("ch.answers")}
              value={other ? "other" : "account"}
              onValueChange={(v) => {
                setOther(v === "other");
                if (v === "account") selectAgent(undefined);
              }}
              options={[
                { value: "account", label: t("ch.answers.account", { agent: accountAgent?.name ?? "" }) },
                { value: "other", label: t("ch.answers.other") },
              ]}
            />
            {other && (
              <AgentSelect
                size="sm"
                channel="both"
                label={t("ch.answers.pick", { name: person.name })}
                value={d.agent_id}
                onChange={(id) => id && selectAgent(id)}
              />
            )}
          </CardField>
          <CardField label={t("ch.who.is")} hint={t("ch.who.isHint")}>
            <Textarea
              aria-label={t("ch.who.is")}
              rows={3}
              placeholder={t("ch.who.placeholder")}
              value={d.note}
              onChange={(e) => setD({ ...d, note: e.currentTarget.value })}
            />
          </CardField>
          <CardField label={t("ch.rules")} hint={t("ch.rulesHint")}>
            <Textarea
              aria-label={t("ch.rules")}
              rows={2}
              placeholder={t("ch.rules.placeholder")}
              value={d.rules}
              onChange={(e) => setD({ ...d, rules: e.currentTarget.value })}
            />
          </CardField>
          <CardField label={t("ch.may")} hint={t("ch.may.close")}>
            <ul className="chan__perms">
              {RIGHTS.slice(0, 3).map(right)}
              <li className="chan__right">
                <span className="chan__rightlabel">
                  {t("ch.perm.projectReading")}
                  <span className="chan__righthint">{projectReadingHint}</span>
                  {person.perms.project_reading && d.agent_id !== person.agent_id && (
                    <span className="chan__righthint">{t("ch.perm.projectReadingReset")}</span>
                  )}
                </span>
                <SegmentedControl
                  size="sm"
                  label={t("ch.perm.projectReading")}
                  disabled={!projectAvailable}
                  value={projectAvailable && d.perms.project_reading ? "on" : "off"}
                  onValueChange={(v) => setD((x) => ({ ...x, perms: { ...x.perms, project_reading: v === "on" } }))}
                  options={[
                    { value: "off", label: t("ch.right.no") },
                    { value: "on", label: t("ch.right.yes") },
                  ]}
                />
              </li>
              {right("any_hour")}
            </ul>
          </CardField>
          <ContactTools person={person} />
        </>
      )}
      <ItsMine person={person} onDone={onClose} />
    </ChatCard>
  );
}

type How = "alone" | "show" | "none";
/** The two switches a contact has for being answered, as one choice. */
const HOW: Record<How, { muted: boolean; supervised: boolean }> = {
  alone: { muted: false, supervised: false },
  show: { muted: false, supervised: true },
  none: { muted: true, supervised: false },
};
const howOf = (p: Person): How => (p.muted ? "none" : p.supervised ? "show" : "alone");

/** The few things most people change of someone, and what else is set for them. */
function SimpleContact({
  person,
  name,
  how,
  note,
  agent,
  onChange,
}: {
  person: Person;
  name: string;
  how: How;
  note: string;
  /** Who answers them, when it is not who answers the account. */
  agent: string | undefined;
  onChange(patch: { name?: string; how?: How; note?: string }): void;
}) {
  const t = useT();
  const more = [
    agent && t("card.note.agent", { agent }),
    person.rules?.trim() && t("card.note.rules"),
    SAVED_RIGHTS.some((k) => person.perms[k] !== undefined && person.perms[k] !== false && person.perms[k] !== "off") &&
      t("card.note.perms"),
  ].filter(Boolean);
  return (
    <>
      <CardField label={t("ch.name")}>
        <Input aria-label={t("ch.name")} value={name} onChange={(e) => onChange({ name: e.currentTarget.value })} />
      </CardField>
      <CardField label={t("card.how")} hint={t(`card.how.${how}Hint`)}>
        <SegmentedControl
          size="sm"
          label={t("card.how")}
          value={how}
          onValueChange={(v) => onChange({ how: v === "show" || v === "none" ? v : "alone" })}
          options={(["alone", "show", "none"] as const).map((value) => ({ value, label: t(`card.how.${value}`) }))}
        />
      </CardField>
      <CardField label={t("card.knows")} hint={t("card.knowsHint")}>
        <Textarea
          aria-label={t("card.knows")}
          rows={4}
          placeholder={t("ch.who.placeholder")}
          value={note}
          onChange={(e) => onChange({ note: e.currentTarget.value })}
        />
      </CardField>
      <div className="chan__switches">
        <BlockSwitch person={person} />
      </div>
      {more.length > 0 && (
        <p className="pform__hint">
          {more.join(" ")}{" "}
          <Button size="sm" variant="link" onClick={() => setPrefs({ channelView: "advanced" })}>
            {t("simple.see")}
          </Button>
        </p>
      )}
    </>
  );
}

/** Blocking keeps out all they send, on every account with their address; it applies at once. */
function BlockSwitch({ person }: { person: Person }) {
  const t = useT();
  const hints = usePack("account");
  const [blocking, setBlocking] = useState<boolean>();
  return (
    <Switch
      size="sm"
      label={t("tg.role.blocked")}
      description={hints ? t("ch.blockHint") : undefined}
      checked={blocking ?? person.role === "blocked"}
      onCheckedChange={(on) => {
        setBlocking(on);
        void setPersonRole(person, on ? "blocked" : "contact").then(() => setBlocking(undefined));
      }}
    />
  );
}

/** Silenced and supervised apply at once, each a switch that shows where it stands. */
function ContactSwitches({ person, mailbox }: { person: Person; mailbox: boolean }) {
  const t = useT();
  // What was just switched shows right away; the saved contact catches up.
  const [mine, setMine] = useState<{ muted?: boolean; supervised?: boolean }>({});
  const muted = mine.muted ?? person.muted;
  const supervised = mine.supervised ?? person.supervised;
  const flip = async (key: "muted" | "supervised", on: boolean) => {
    setMine((m) => ({ ...m, [key]: on }));
    await saveContact(person.id, { name: person.name, [key]: on });
    setMine((m) => ({ ...m, [key]: undefined }));
  };
  return (
    <div className="chan__switches">
      <Switch
        size="sm"
        label={t("ch.muted")}
        description={t("ch.muteHint")}
        checked={muted}
        onCheckedChange={(on) => void flip("muted", on)}
      />
      <Switch
        size="sm"
        label={t("ch.supervise")}
        description={t("ch.superviseHint")}
        checked={Boolean(supervised)}
        onCheckedChange={(on) => void flip("supervised", on)}
      />
      {!mailbox && <BlockSwitch person={person} />}
    </div>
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
    <CardField label={t("ch.neverRead")} hint={t("ch.neverReadHint")}>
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

/**
 * An address approved as a contact by mistake that is really the owner's: "This account is mine" gives it (and its
 * chats on that channel) to the owner, after saying what will happen. Once the owner has an account on that channel
 * the question is settled, so it is not offered.
 */
function ItsMine({ person, onDone }: { person: Person; onDone(): void }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const address = person.addresses[0];
  const settled = useChannels((s) => ownerOn(s.persons, address?.channel ?? ""));
  if (!address || settled) return null;
  const claim = async () => {
    setBusy(true);
    const ok = await claimAddress(address.id);
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <div className="chan__mine">
      <div className="chan__minehead">
        <Icons.TriangleAlert size={14} />
        <span>{t("ch.claim.title")}</span>
      </div>
      {asking ? (
        <>
          <p>{t("ch.claim.confirm", { name: person.name })}</p>
          <div className="chan__mineact">
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
              {t("common.cancel")}
            </Button>
            <Button size="sm" loading={busy} onClick={() => void claim()}>
              {t("ch.claim.do")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="chan__minehint">{t("ch.claim.hint")}</p>
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Icons.UserRound size={14} />}
            onClick={() => setAsking(true)}
          >
            {t("ch.claim")}
          </Button>
        </>
      )}
    </div>
  );
}
