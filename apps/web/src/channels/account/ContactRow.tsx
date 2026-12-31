// One line of an account's contacts: who, how they stand, and the one thing to do about it. A click opens what is set
// for them under the line; "Go to the chat" is the way out.
import type { ChannelInfo, PairingRequest, Person } from "@apx/protocol";
import { Badge, Button, IconButton, Icons, Input, Menu, Select } from "@apx/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { shortWhen } from "../../common/format.ts";
import { saveContact } from "../../data/channels.ts";
import { notify } from "../../data/notices.ts";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { useAdvancedView } from "../AdvancedSwitch.tsx";
import { blockSeen, loadBlocks, unblock } from "../blocks.ts";
import { ContactFields } from "../ContactFields.tsx";
import { useContactDraft } from "../contactDraft.ts";
import { howOf } from "../contactEdits.ts";
import { hasComments } from "../kinds.ts";
import { PersonAvatar } from "../PersonAvatar.tsx";
import { phoneOf } from "../PhoneForm.tsx";
import { initials, RELATION_KEY, RELATIONS } from "../people.ts";
import { removePerson, setPersonRole } from "../personWrites.ts";
import { usePairing } from "../StartRows.tsx";
import { AskMine } from "./AskMine.tsx";
import { Confirm } from "./Confirm.tsx";
import type { ContactLine } from "./contactLines.ts";
import { keepSeen } from "./seen.ts";
import type { CardDraft, PaneProps } from "./types.ts";

/** A saved contact picked before they have a chat: the channel list names them instead of a chat. */
const PERSON_PICK = "person:";

type Asking = "mine" | "notMine" | "forget";

export function ContactRow({
  line,
  channel,
  open,
  onOpen,
  onCard,
  onHours,
  leave,
}: Pick<PaneProps, "channel" | "leave"> & {
  line: ContactLine;
  open: boolean;
  onOpen(on: boolean): void;
  onCard(card: CardDraft | undefined): void;
  onHours(): void;
}) {
  const t = useT();
  const { person, state, block } = line;
  // Under a whole domain's block only: that line is the one to lift.
  const locked = state === "blocked" && !line.lifts.length && Boolean(block);
  const [asking, setAsking] = useState<Asking>();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    await work();
    setBusy(false);
  };
  const shut = async () => {
    if (person) await setPersonRole(person, "blocked").then(() => loadBlocks(channel.id));
    else if (line.address) await blockSeen(channel.id, line.address);
  };
  const letIn = async () => {
    if (person?.role === "blocked") await setPersonRole(person, "contact").then(() => loadBlocks(channel.id));
    else for (const id of line.lifts) await unblock(channel.id, id);
  };
  const handle = line.address ? phoneOf(line.address) : undefined;
  // The owner does not talk to the agent where people only comment.
  const mineHere = !hasComments(channel.type);
  const menu =
    state === "owner"
      ? [{ label: t("acct.notMine"), onSelect: () => setAsking("notMine") }]
      : person || line.seen
        ? [
            ...(mineHere ? [{ label: t("ch.claim"), onSelect: () => setAsking("mine") }] : []),
            ...(person
              ? [
                  ...(mineHere ? [{ type: "separator" as const }] : []),
                  { label: t("tg.forget"), danger: true, onSelect: () => setAsking("forget") },
                ]
              : []),
          ]
        : [];
  const opens = state !== "owner" && Boolean(person || line.seen);
  return (
    <li className={`acct__contact${open ? " is-open" : ""}`}>
      <Line
        name={state === "owner" ? t("ch.youNamed", { name: line.name }) : line.name}
        personId={person?.id}
        sub={subLine(line, handle, t)}
        {...(opens ? { open, onOpen: () => onOpen(!open) } : {})}
      >
        <Standing line={line} channel={channel} />
        {state === "waiting" && person && (
          <Button
            size="sm"
            loading={busy}
            onClick={() => void run(() => saveContact(person.id, { name: person.name, muted: false }))}
          >
            {t("people.accept")}
          </Button>
        )}
        {state === "blocked"
          ? !locked && (
              <Button
                size="sm"
                variant="ghost"
                loading={busy}
                aria-label={t("acct.blocked.undo", { name: line.name })}
                onClick={() => void run(letIn)}
              >
                {t("tg.unblock")}
              </Button>
            )
          : state !== "owner" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                aria-label={t("people.blockOne", { name: line.name })}
                onClick={() => void run(shut)}
              >
                {t("tg.block")}
              </Button>
            )}
        {menu.length > 0 && <More items={menu} name={line.name} />}
      </Line>
      {open && opens && (
        <div className="acct__card">
          {person ? (
            <Card person={person} channel={channel} onCard={onCard} onHours={onHours}>
              <ToChat line={line} channel={channel} leave={leave} />
            </Card>
          ) : (
            <OnlyWrote line={line} channel={channel}>
              <ToChat line={line} channel={channel} leave={leave} />
            </OnlyWrote>
          )}
        </div>
      )}
      {(asking === "mine" || asking === "notMine") && (
        <AskMine kind={asking} line={line} channelId={channel.id} done={() => setAsking(undefined)} />
      )}
      {asking === "forget" && person && (
        <Confirm
          danger
          title={t("people.forget.title", { name: person.name })}
          body={[
            "people.forget.gone" as const,
            state === "blocked" ? ("people.forget.staysBlocked" as const) : ("people.forget.stays" as const),
            "people.forget.undo" as const,
          ].map((k) => (
            <span key={k} className="acct__says">
              {t(k)}
            </span>
          ))}
          yes={t("people.forget.do")}
          onYes={() => {
            setAsking(undefined);
            onCard(undefined);
            void removePerson(person.id);
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
    </li>
  );
}

/** Someone who asked to be let in and is not on file yet, with what they said. */
export function WaitingRow({ request }: { request: PairingRequest }) {
  const t = useT();
  const { linked, whatsapp, ownNumber, busy, answer, block } = usePairing(request);
  const [mine, setMine] = useState(false);
  const [code, setCode] = useState("");
  const address = phoneOf(request.external_id);
  // A phone number says who it is; other apps' ids say nothing.
  const number = address.startsWith("+") && address !== request.name && address;
  const mark = () => (whatsapp ? void answer(request.code, "owner") : setMine(true));
  return (
    <li className="acct__contact">
      <Line
        name={request.name}
        personId={undefined}
        sub={[number, request.text && `“${request.text}”`].filter(Boolean).join(" · ") || address}
      >
        <Button size="sm" loading={busy} onClick={() => void answer(request.code, "contact")}>
          {t("people.accept")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-label={t("people.blockOne", { name: request.name })}
          onClick={() => void block()}
        >
          {t("tg.block")}
        </Button>
        <More
          name={request.name}
          items={[
            { label: t("tg.ignore"), onSelect: () => void answer(request.code, "deny") },
            ...(ownNumber ? [] : [{ label: t(whatsapp ? "ch.itsMyNumber" : "ch.itsMe"), onSelect: mark }]),
          ]}
        />
      </Line>
      {mine && !linked && (
        <div className="acct__card">
          <p className="pform__hint">{t("ch.itsMeHint")}</p>
          <div className="acct__carddo">
            <Input
              aria-label={t("tg.code")}
              autoFocus
              inputMode="numeric"
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
            />
            <Button size="sm" variant="ghost" onClick={() => setMine(false)}>
              {t("common.cancel")}
            </Button>
            <Button size="sm" disabled={code.length !== 6} loading={busy} onClick={() => void answer(code, "owner")}>
              {t("tg.link")}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

function Line({
  name,
  personId,
  sub,
  open,
  onOpen,
  children,
}: {
  name: string;
  personId: string | undefined;
  sub: string | undefined;
  open?: boolean;
  onOpen?(): void;
  children: ReactNode;
}) {
  const who = (
    <>
      <PersonAvatar personId={personId} name={name} fallback={initials(name)} size={30} />
      <span className="acct__contactmain">
        <span className="acct__contactname">{name}</span>
        {sub && <span className="acct__contactsub">{sub}</span>}
      </span>
    </>
  );
  return (
    <div className="acct__contactline">
      {onOpen ? (
        // ui: the person's picture and two lines are the button that opens their card; no kit button holds them.
        <button type="button" className="acct__contactwho" aria-expanded={open} onClick={onOpen}>
          {who}
          <Icons.ChevronDown size={14} className="acct__contactarrow" />
        </button>
      ) : (
        <span className="acct__contactwho">{who}</span>
      )}
      <span className="acct__contactdo">{children}</span>
    </div>
  );
}

function More({ items, name }: { items: Parameters<typeof Menu>[0]["items"]; name: string }) {
  const t = useT();
  return (
    <Menu
      align="end"
      trigger={<IconButton size="sm" label={t("people.more", { name })} icon={<Icons.Ellipsis size={14} />} />}
      items={items}
    />
  );
}

/** Under the name: what a blocked one tried, or their relation or address and when they last wrote. */
function subLine(line: ContactLine, handle: string | undefined, t: ReturnType<typeof useT>): string | undefined {
  const { person, block, seen } = line;
  if (line.state === "blocked") {
    const when = block?.last_dropped_at ? shortWhen(block.last_dropped_at) : "";
    const said = block?.dropped
      ? t(block.dropped === 1 ? "acct.blocked.dropped.one" : "acct.blocked.dropped.many", { n: block.dropped, when })
      : t("acct.blocked.quiet");
    const all = block && !line.lifts.length && t("people.domainBlocked", { domain: block.address });
    return [handle !== line.name && handle, all, said].filter(Boolean).join(" · ");
  }
  if (line.state === "owner") return handle && t("acct.youBy", { address: handle });
  return [
    person?.relation ? t(RELATION_KEY[person.relation]) : handle !== line.name && handle,
    seen?.where && t("people.wroteIn", { where: seen.where }),
    line.at ? shortWhen(line.at) : t("acct.noMessages"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How they are answered here, in the words of their card; what needs no telling shows nothing. */
function Standing({ line, channel }: { line: ContactLine; channel: ChannelInfo }) {
  const t = useT();
  const { person, state } = line;
  if (state === "owner") return <Badge tone="neutral">{t("tg.role.owner")}</Badge>;
  if (state === "blocked") return <Badge tone="danger">{t("tg.role.blocked")}</Badge>;
  if (state !== "answered" || !person) return null;
  const how = channel.owner_only && !person.agent_id ? "none" : howOf(person);
  const label: MessageKey = `people.is.${how}`;
  return <Badge tone={how === "show" ? "warning" : how === "none" ? "neutral" : "brand"}>{t(label)}</Badge>;
}

/** Leaves the settings for their chat, asking first when something is not saved. */
function ToChat({ line, channel, leave }: { line: ContactLine } & Pick<PaneProps, "channel" | "leave">) {
  const t = useT();
  const { person, seen, chat } = line;
  return (
    <Button
      size="sm"
      variant="secondary"
      leadingIcon={<Icons.MessageSquare size={14} />}
      onClick={() =>
        leave(() => {
          go.closeChannelDialogs();
          go.channel(channel.id, chat ?? (person ? `${PERSON_PICK}${person.id}` : (seen?.thread_id ?? "")));
        })
      }
    >
      {t(person ? "people.toChat" : "acct.openWhere")}
    </Button>
  );
}

/** What is set for them, saved here or with the settings. */
function Card({
  person,
  channel,
  onCard,
  onHours,
  children,
}: {
  person: Person;
  channel: ChannelInfo;
  onCard(card: CardDraft | undefined): void;
  onHours(): void;
  children: ReactNode;
}) {
  const t = useT();
  const advanced = useAdvancedView();
  const form = useContactDraft(person, channel);
  const { dirty } = form;
  const latest = useRef({ form, onCard });
  latest.current = { form, onCard };
  useEffect(() => {
    latest.current.onCard(
      dirty ? { save: () => latest.current.form.save(), discard: () => latest.current.form.reset() } : undefined,
    );
  }, [dirty]);
  useEffect(() => () => latest.current.onCard(undefined), []);
  return (
    <>
      <ContactFields person={person} channel={channel} form={form} advanced={advanced} onAccount={onHours} />
      <div className="acct__carddo">
        {children}
        <span className="chan__spacer" />
        <Button
          size="sm"
          disabled={!dirty || !form.d.name.trim()}
          loading={form.busy}
          onClick={() => void form.save().then((ok) => ok && notify(t("ch.saved"), "info"))}
        >
          {t("common.save")}
        </Button>
      </div>
    </>
  );
}

/**
 * Someone who only wrote in a room: a relation keeps them as a contact the owner has not looked at yet, and answers
 * nobody who was not answered before.
 */
function OnlyWrote({ line, channel, children }: { line: ContactLine; channel: ChannelInfo; children: ReactNode }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const keep = async (v: string | null) => {
    const relation = RELATIONS.find((r) => r === v);
    if (!relation || !line.address) return;
    setBusy(true);
    await keepSeen(channel.id, line.address, "contact", relation);
    setBusy(false);
  };
  return (
    <>
      <p className="pform__hint">{t("people.onlyWrote")}</p>
      <div className="acct__carddo">
        <Select
          size="sm"
          label={t("acct.relationOf", { name: line.name })}
          placeholder={t("ch.relation")}
          value=""
          disabled={busy}
          onValueChange={(v) => void keep(v)}
          options={RELATIONS.map((r) => ({ value: r, label: t(RELATION_KEY[r]) }))}
        />
        {children}
      </div>
    </>
  );
}
