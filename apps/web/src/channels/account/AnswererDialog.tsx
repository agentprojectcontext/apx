// "New agent to answer": who it is and whom it answers, before anything is made. Cancel leaves everything as it was.
import type { Agent, ChannelInfo, Person } from "@apx/protocol";
import { nextName } from "@apx/protocol/new-account";
import {
  AgentAvatar,
  BLOB_NAMES,
  Button,
  Checkbox,
  Dialog,
  Field,
  Icons,
  Input,
  PickRow,
  SearchField,
  SegmentedControl,
  SettingRow,
} from "@apx/ui";
import { useMemo, useState } from "react";
import { About } from "../../common/About.tsx";
import { FacePicker } from "../../common/FacePicker.tsx";
import { servingAgents } from "../../common/pickers/agents.ts";
import { useChannels } from "../../data/channels.ts";
import { blobOf } from "../../data/identity.ts";
import { useData } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { phoneOf } from "../PhoneForm.tsx";
import { type Changed, leaveTo } from "./answerer.ts";
import { Personality } from "./Personality.tsx";

/** With this many people, finding one takes a search. */
const SEARCH_FROM = 8;

export function AnswererDialog({
  channel,
  current,
  person,
  onDone,
  onClose,
}: {
  channel: ChannelInfo;
  /** Who answers now: not offered as another. */
  current: string | undefined;
  /** Asked for one person: only they pass to it unless the owner says more. */
  person?: Person;
  onDone(done: Changed): void;
  onClose(): void;
}) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const persons = useChannels((s) => s.persons);
  const have = useMemo(() => servingAgents(Object.values(agents)).filter((a) => a.id !== current), [agents, current]);
  const people = useMemo(
    () => persons.filter((p) => p.role === "contact" && p.addresses.some((a) => a.channel === channel.id)),
    [persons, channel.id],
  );
  const [first] = useState(() => {
    const all = Object.values(agents);
    const faces = new Set(all.map((a) => blobOf(a)));
    return {
      name: nextName(
        t("new.agentName"),
        all.map((a) => a.name),
      ),
      face: BLOB_NAMES.find((b) => !faces.has(b)) ?? BLOB_NAMES[0],
    };
  });
  const [kind, setKind] = useState<"new" | "have">("new");
  const [name, setName] = useState(first.name);
  const [face, setFace] = useState<string>(first.face ?? "");
  const [faces, setFaces] = useState(false);
  const [manner, setManner] = useState("");
  const [picked, setPicked] = useState<Agent>();
  const [some, setSome] = useState(Boolean(person));
  const [who, setWho] = useState<string[]>(person ? [person.id] : []);
  const [busy, setBusy] = useState(false);
  const own = people.filter((p) => p.agent_id && p.agent_id !== picked?.id).map((p) => p.name);
  const accounts = useChannels((s) => s.channels);
  // Their own agent answers them everywhere, also where nobody but the owner gets an answer today.
  const opened = !some
    ? []
    : people
        .filter((p) => who.includes(p.id) && !p.agent_id)
        .flatMap((p) => {
          const shut = accounts.filter((c) => c.owner_only && p.addresses.some((a) => a.channel === c.id));
          return shut.length ? [`${p.name} (${shut.map((c) => c.label).join(", ")})`] : [];
        });
  const ready = (kind === "new" ? name.trim() : picked) && (!some || who.length);
  const done = async () => {
    setBusy(true);
    const changed = await leaveTo({
      id: channel.id,
      ...(kind === "have" && picked
        ? { agent: picked.id }
        : { name: name.trim(), blob: face, ...(manner.trim() ? { personality: manner.trim() } : {}) }),
      ...(some ? { people: who } : {}),
    });
    setBusy(false);
    if (changed) onDone(changed);
  };
  return (
    <Dialog
      open
      size="md"
      className="newans"
      title={t("who.new")}
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && onClose()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!ready} loading={busy} onClick={() => void done()}>
            {t(kind === "new" ? "who.create" : "who.use")}
          </Button>
        </>
      }
    >
      <div className="newans__body">
        {have.length > 0 && (
          <SegmentedControl
            size="sm"
            label={t("who.which")}
            value={kind}
            onValueChange={(v) => setKind(v === "have" ? "have" : "new")}
            options={[
              { value: "new", label: t("who.which.new") },
              { value: "have", label: t("who.which.have") },
            ]}
          />
        )}
        {kind === "new" ? (
          <>
            <div className="newans__who">
              <AgentAvatar name={name} blob={face} size={52} animated={false} />
              <Field label={t("ch.name")}>
                {(id) => (
                  <Input
                    id={id}
                    autoFocus
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.currentTarget.value)}
                  />
                )}
              </Field>
              <Button size="sm" variant="secondary" aria-expanded={faces} onClick={() => setFaces((v) => !v)}>
                {t("who.face")}
              </Button>
            </div>
            {faces && <FacePicker name={name} value={face} onPick={setFace} />}
            <Personality opened value={manner} onChange={setManner} />
          </>
        ) : (
          <div className="newans__have">
            {have.map((a) => (
              <PickRow
                key={a.id}
                title={a.name}
                leading={<AgentAvatar name={a.name} blob={blobOf(a)} size={24} animated={false} />}
                selected={picked?.id === a.id}
                trailing={picked?.id === a.id && <Icons.Check size={16} />}
                onClick={() => setPicked(a)}
              />
            ))}
          </div>
        )}
        <SettingRow
          title={t("who.whom")}
          help={<About what={t("who.whom")}>{t("who.whom.help")}</About>}
          {...(some
            ? {}
            : {
                description: own.length
                  ? t(own.length === 1 ? "who.whom.keeps.one" : "who.whom.keeps.other", { list: own.join(", ") })
                  : t("who.whom.all.hint"),
              })}
        >
          <SegmentedControl
            size="sm"
            label={t("who.whom")}
            value={some ? "some" : "all"}
            onValueChange={(v) => setSome(v === "some")}
            options={[
              { value: "all", label: t("who.whom.all") },
              { value: "some", label: t("who.whom.some") },
            ]}
          />
        </SettingRow>
        {some && <PickPeople people={people} channel={channel.id} value={who} onChange={setWho} />}
        {some && who.length > 0 && (
          <p className="pform__hint">
            {t("who.everywhere")}
            {opened.length > 0 && ` ${t("who.opens", { list: opened.join(", ") })}`}
          </p>
        )}
        {!some && channel.owner_only && <p className="pform__hint">{t("who.wasNobody")}</p>}
      </div>
    </Dialog>
  );
}

/** The account's contacts, to tick; those with an agent of their own say which. */
function PickPeople({
  people,
  channel,
  value,
  onChange,
}: {
  people: Person[];
  channel: string;
  value: string[];
  onChange(ids: string[]): void;
}) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  if (!people.length) return <p className="pform__hint">{t("acct.noContacts")}</p>;
  const line = (p: Person) =>
    [
      phoneOf(p.addresses.find((a) => a.channel === channel)?.external_id ?? ""),
      p.agent_id && agents[p.agent_id] && t("ch.answersBy", { agent: agents[p.agent_id]?.name ?? "" }),
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <div className="newans__people">
      {people.length > SEARCH_FROM && (
        <SearchField
          size="sm"
          aria-label={t("acct.searchContacts")}
          placeholder={t("acct.searchContacts")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      )}
      <fieldset className="newans__ticks" aria-label={t("who.whom")}>
        {people
          .filter((p) => !q || `${p.name} ${p.nickname ?? ""}`.toLowerCase().includes(q))
          .map((p) => (
            <Checkbox
              key={p.id}
              label={p.name}
              description={line(p)}
              checked={value.includes(p.id)}
              onCheckedChange={(on) => onChange(on ? [...value, p.id] : value.filter((id) => id !== p.id))}
            />
          ))}
      </fieldset>
    </div>
  );
}
