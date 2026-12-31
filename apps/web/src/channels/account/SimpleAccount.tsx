// The few things most people change on an account. The first rows are the same on every app, in the same order; the
// app's own come after them. What the full settings say that these do not is told in a line that opens it.
import { CHANNEL_DEFAULTS } from "@apx/protocol/client";
import { newAccountLine } from "@apx/protocol/new-account";
import { Button, Icons, SettingRow, Switch, TagInput, Textarea } from "@apx/ui";
import { type ReactNode, useState } from "react";
import { About } from "../../common/About.tsx";
import { openSetup } from "../../data/channelSetup.ts";
import { useChannels } from "../../data/channels.ts";
import { useData, useShownAgents } from "../../data/state.ts";
import { type T, useT } from "../../i18n/index.ts";
import type { AccountPane } from "../../shell/nav.ts";
import { type ChannelKind, hasComments, isRoomsKind, type RoomsKind, roomsWord } from "../kinds.ts";
import { AnswererNote, AnswererSelect } from "./AnswererSelect.tsx";
import { CommentsRow } from "./CommentsRow.tsx";
import { NameRow } from "./NameRow.tsx";
import { AgentPersonality } from "./Personality.tsx";
import { NO_ROOMS, RoomList, roomName } from "./RoomList.tsx";
import { type SimpleNote, sharedMode, simpleNotes } from "./simpleNotes.ts";
import { ToolsRow } from "./ToolsRow.tsx";
import type { PaneProps } from "./types.ts";
import { WebSites } from "./WebSites.tsx";
import { WhenRow } from "./WhenRow.tsx";
import { WhomRow } from "./WhomRow.tsx";

type Open = (pane: AccountPane) => void;
type Props = Pick<PaneProps, "channel" | "draft" | "set" | "leave"> & {
  kind: ChannelKind;
  people: number;
  waiting: number;
  /** Opens one part of the full settings, for now. */
  open: Open;
};

export function SimpleAccount({ kind, channel, draft, set, leave, people, waiting, open }: Props) {
  const t = useT();
  const agents = useShownAgents();
  const persons = useChannels((s) => s.persons);
  const boss = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary")?.id);
  // An app only the owner writes on has nobody to answer, know about or block.
  const ownerOnly = newAccountLine(kind) === "owner";
  const alone = ownerOnly || draft.owner_only === true;
  const answerer = agents[draft.contacts_agent_id ?? draft.agent_id];
  const notes = ownerOnly ? [] : simpleNotes(channel, persons, waiting, boss);
  return (
    <div className="acct__simple">
      {notes.map((n) => (
        <Note key={n.kind} onOpen={() => open(n.pane)}>
          {noteText(n, agents[n.kind === "boss" ? n.agent : ""]?.name ?? "", t)}
        </Note>
      ))}
      {!ownerOnly && answerer && (
        <SettingRow
          className="acct__setup"
          title={t("simple.setup")}
          description={t("simple.setup.hint", { agent: answerer.name })}
        >
          <Button
            size="sm"
            leadingIcon={<Icons.MessageCircle size={14} />}
            onClick={() => leave(() => void openSetup(channel.id))}
          >
            {t("simple.setup.open", { agent: answerer.name })}
          </Button>
        </SettingRow>
      )}
      <NameRow channel={channel} draft={draft} set={set} />
      <OnRow channel={channel} draft={draft} set={set} open={open} />
      {!ownerOnly && (
        <>
          <SettingRow title={t("simple.who")} help={<About what={t("simple.who")}>{t("who.help")}</About>}>
            <AnswererSelect channel={channel} draft={draft} set={set} leave={leave} none={t("simple.nobody")} />
          </SettingRow>
          <AnswererNote channel={channel} draft={draft} set={set} leave={leave} />
          {!alone && answerer?.serving && <AgentPersonality key={answerer.id} agent={answerer.id} />}
        </>
      )}
      {!alone && (
        <>
          <WhomRow channel={channel} draft={draft} set={set} />
          {hasComments(kind) && (
            <CommentsRow channel={channel} draft={draft} set={set} onToken={() => open("account")} />
          )}
          <WhenRow channel={channel} draft={draft} set={set} />
          <WebRow draft={draft} set={set} />
          <ToolsRow
            key={channel.id}
            channel={channel}
            answerer={draft.contacts_agent_id ?? draft.agent_id}
            leave={leave}
          />
          <KnowsRow draft={draft} set={set} />
        </>
      )}
      {!ownerOnly && (
        <SettingRow
          title={t(kind === "email" ? "acct.pane.senders" : "simple.people")}
          description={
            people === 0
              ? t("simple.people.none")
              : t(people === 1 ? "simple.people.one" : "simple.people.other", { n: people })
          }
        >
          <See onClick={() => open("contacts")} what={t(kind === "email" ? "acct.pane.senders" : "simple.people")} />
        </SettingRow>
      )}
      {isRoomsKind(kind) && !hasComments(kind) && (
        <PlacesRow kind={kind} channel={channel} draft={draft} set={set} open={open} />
      )}
      {kind === "email" && <SendersRow draft={draft} set={set} />}
    </div>
  );
}

function noteText(n: SimpleNote, agent: string, t: T): string {
  if (n.kind === "boss") return t("simple.note.boss", { agent });
  return t(`simple.note.${n.kind}.${n.count === 1 ? "one" : "other"}`, { n: n.count });
}

/** One line on something the simple settings do not hold, with the way to it. */
function Note({ children, onOpen, action }: { children: ReactNode; onOpen(): void; action?: string }) {
  const t = useT();
  return (
    <div className="acct__note">
      <span>{children}</span>
      <Button size="sm" variant="link" onClick={onOpen}>
        {action ?? t("simple.see")}
      </Button>
    </div>
  );
}

const See = ({ onClick, what, label }: { onClick(): void; what: string; label?: string }) => {
  const t = useT();
  const text = label ?? t("simple.see");
  return (
    <Button size="sm" variant="secondary" aria-label={`${text}: ${what}`} onClick={onClick}>
      {text}
    </Button>
  );
};

/** A row that opens what it is about under itself, and closes it again. */
function Fold({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description: string;
  action: string;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingRow title={title} description={description}>
        <See what={title} label={open ? t("simple.fold") : action} onClick={() => setOpen((v) => !v)} />
      </SettingRow>
      {open && <div className="acct__fold">{children}</div>}
    </>
  );
}

function OnRow({ channel, draft, set, open }: Pick<Props, "channel" | "draft" | "set" | "open">) {
  const t = useT();
  const broken = draft.enabled && channel.enabled && channel.status !== "running";
  return (
    <>
      <SettingRow
        title={t("simple.on")}
        description={draft.enabled ? t(`tg.status.${channel.enabled ? channel.status : "off"}`) : t("simple.off")}
      >
        <Switch
          size="sm"
          checked={draft.enabled}
          onCheckedChange={(enabled) => set({ enabled })}
          aria-label={t("simple.on")}
        />
      </SettingRow>
      {broken && (
        <Note onOpen={() => open("account")} action={t("simple.fix")}>
          {t(channel.qr ? "simple.linking" : "simple.broken")}
        </Note>
      )}
    </>
  );
}

function WebRow({ draft, set }: Pick<Props, "draft" | "set">) {
  const t = useT();
  const research = draft.research ?? CHANNEL_DEFAULTS.research;
  return (
    <>
      <SettingRow
        title={t("simple.web")}
        help={<About what={t("simple.web")}>{t("simple.web.help")}</About>}
        {...(research === "owner" ? { description: t("simple.web.owner") } : {})}
      >
        <Switch
          size="sm"
          checked={research === "everyone"}
          onCheckedChange={(on) => set({ research: on ? "everyone" : "off" })}
          aria-label={t("simple.web")}
        />
      </SettingRow>
      <WebSites draft={draft} set={set} />
    </>
  );
}

function KnowsRow({ draft, set }: Pick<Props, "draft" | "set">) {
  const t = useT();
  const some = Boolean(draft.knowledge?.trim());
  return (
    <Fold
      title={t("acct.knowledge")}
      description={t(some ? "simple.knows.some" : "simple.knows.none")}
      action={t(some ? "simple.change" : "simple.write")}
    >
      <Textarea
        aria-label={t("acct.knowledge")}
        rows={6}
        maxLength={12_000}
        value={draft.knowledge ?? ""}
        onChange={(e) => set({ knowledge: e.currentTarget.value })}
      />
    </Fold>
  );
}

/** The account's groups, spaces or channels: which ones and when it speaks there. */
function PlacesRow({
  kind,
  channel,
  draft,
  set,
  open,
}: Pick<Props, "channel" | "draft" | "set" | "open"> & { kind: RoomsKind }) {
  const t = useT();
  const word = roomsWord(kind);
  const cur = draft.rooms ?? channel.rooms ?? NO_ROOMS;
  const ownLine = kind === "whatsapp" && draft.self_owner === true;
  const readOnly = ownLine && cur.as_owner !== true;
  const [first, ...more] = cur.rooms;
  const mode = sharedMode(cur.rooms);
  const names =
    first &&
    (more.length ? t("simple.places.more", { name: roomName(kind, first), n: more.length }) : roomName(kind, first));
  const line = cur.off
    ? t("simple.places.off")
    : names
      ? [names, mode && t(`simple.mode.${readOnly ? "read" : mode}`)].filter(Boolean).join(", ")
      : t("simple.places.none");
  const special = cur.rooms.some((r) => r.agent_id)
    ? t("simple.note.places.agent")
    : cur.rooms.length && cur.owner_only
      ? t("simple.note.places.owner")
      : cur.rooms.length && readOnly
        ? t("simple.note.places.read")
        : undefined;
  return (
    <>
      <Fold title={t(`acct.pane.${word}`)} description={line} action={t("simple.choose")}>
        {cur.off ? (
          <SettingRow title={t(`rooms.on.${word}`)}>
            <Switch
              size="sm"
              checked={false}
              onCheckedChange={() => set({ rooms: { ...cur, off: false } })}
              aria-label={t(`rooms.on.${word}`)}
            />
          </SettingRow>
        ) : (
          <RoomList
            channel={{ ...channel, rooms: cur }}
            kind={kind}
            readOnly={readOnly}
            save={(rooms) => set({ rooms })}
          />
        )}
      </Fold>
      {special && !cur.off && <Note onOpen={() => open("rooms")}>{special}</Note>}
    </>
  );
}

/** Email: whose mail is answered. */
function SendersRow({ draft, set }: Pick<Props, "draft" | "set">) {
  const t = useT();
  const { email } = draft;
  if (!email) return null;
  const list = email.allowed;
  return (
    <Fold
      title={t("em.allowed")}
      description={
        list.length
          ? t("simple.senders.some", { list: list.slice(0, 3).join(", ") + (list.length > 3 ? "…" : "") })
          : t("simple.senders.any")
      }
      action={t("simple.choose")}
    >
      <TagInput
        label={t("em.allowed")}
        className="emailallowed"
        max={50}
        placeholder={t("em.allowedPlaceholder")}
        value={list}
        onValueChange={(allowed) => set({ email: { ...email, allowed } })}
      />
    </Fold>
  );
}
