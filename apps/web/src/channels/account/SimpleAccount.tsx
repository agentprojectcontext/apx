// The few things most people change on an account. The first rows are the same on every app, in the same order; the
// app's own come after them. What the full settings say that these do not is told in a line that opens it.
import type { ChannelInfo } from "@apx/protocol";
import { CHANNEL_DEFAULTS } from "@apx/protocol/client";
import { newAccountLine } from "@apx/protocol/new-account";
import { Button, Select, SettingRow, Switch, TagInput, Textarea } from "@apx/ui";
import { type ReactNode, useEffect, useState } from "react";
import { DAY_KEY } from "../../common/dayKeys.ts";
import { WEEK } from "../../common/week.ts";
import { useChannels } from "../../data/channels.ts";
import { useData, useShownAgents } from "../../data/state.ts";
import { agentGuide, saveAgentGuide } from "../../data/team.ts";
import { type MessageKey, type T, useT } from "../../i18n/index.ts";
import type { AccountPane } from "../../shell/nav.ts";
import { loadBlocks, useBlocks } from "../blocks.ts";
import { type ChannelKind, isRoomsKind, type RoomsKind, roomsWord } from "../kinds.ts";
import { AnswererSelect } from "./AnswererSelect.tsx";
import { listsOnly } from "./ApprovalsPane.tsx";
import { FIRST_HOURS } from "./BehaviorPane.tsx";
import { BlockedPane } from "./BlockedPane.tsx";
import { Personality } from "./Personality.tsx";
import { NO_ROOMS, RoomList, roomName } from "./RoomList.tsx";
import { everyDay, type SimpleNote, sharedMode, simpleNotes } from "./simpleNotes.ts";
import type { PaneProps } from "./types.ts";

type Open = (pane: AccountPane) => void;
type Props = Pick<PaneProps, "channel" | "draft" | "set"> & {
  kind: ChannelKind;
  people: number;
  waiting: number;
  /** Opens one part of the full settings, for now. */
  open: Open;
};

export function SimpleAccount({ kind, channel, draft, set, people, waiting, open }: Props) {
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
      <OnRow channel={channel} draft={draft} set={set} open={open} />
      {!ownerOnly && (
        <>
          <SettingRow title={t("simple.who")}>
            <AnswererSelect channel={channel} draft={draft} set={set} none={t("simple.nobody")} />
          </SettingRow>
          {!alone && answerer?.serving && <Manner key={answerer.id} agent={answerer.id} />}
        </>
      )}
      {!alone && (
        <>
          <WhomRow channel={channel} draft={draft} set={set} />
          <HoursRow draft={draft} set={set} open={open} />
          <WebRow draft={draft} set={set} />
          <KnowsRow draft={draft} set={set} />
        </>
      )}
      {!ownerOnly && (
        <>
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
          <BlockedRow channel={channel} />
        </>
      )}
      {isRoomsKind(kind) && <PlacesRow kind={kind} channel={channel} draft={draft} set={set} open={open} />}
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

/** How the agent made for people is with them: its own words, kept apart from the account's settings. */
function Manner({ agent }: { agent: string }) {
  const [saved, setSaved] = useState<string>();
  const [text, setText] = useState("");
  useEffect(() => {
    let live = true;
    void agentGuide(agent).then((words) => {
      if (!live || words === undefined) return;
      setSaved(words);
      setText(words);
    });
    return () => {
      live = false;
    };
  }, [agent]);
  if (saved === undefined) return null;
  return (
    <Personality
      value={text}
      onChange={setText}
      onLeave={(words) => {
        if (words.trim() !== saved) void saveAgentGuide(agent, words.trim()).then((ok) => ok && setSaved(words.trim()));
      }}
    />
  );
}

function WhomRow({ channel, draft, set }: Pick<Props, "channel" | "draft" | "set">) {
  const t = useT();
  const lists = listsOnly({ type: channel.type, self_owner: draft.self_owner });
  // Where "pair" sends nothing, it is the way to wait for the owner's yes. A code is offered in the full settings only.
  const offered = ["answer", lists ? "pair" : "ask", "ignore"] as const;
  const options = offered.some((o) => o === draft.strangers) ? offered : [...offered, draft.strangers];
  const word = (v: ChannelInfo["strangers"]) => (lists && v === "pair" ? "ask" : v);
  const n = (draft.limits ?? CHANNEL_DEFAULTS.limits).per_contact_hour;
  return (
    <SettingRow title={t("simple.whom")} description={t(`simple.whom.${word(draft.strangers)}Hint`, { n })}>
      <Select
        size="sm"
        label={t("simple.whom")}
        value={draft.strangers}
        onValueChange={(v) => {
          const strangers = options.find((o) => o === v);
          if (strangers) set({ strangers });
        }}
        options={options.map((value) => ({ value, label: t(`simple.whom.${word(value)}`) }))}
      />
    </SettingRow>
  );
}

function HoursRow({ draft, set, open }: Pick<Props, "draft" | "set" | "open">) {
  const t = useT();
  const { hours } = draft;
  const days =
    hours &&
    (everyDay(hours)
      ? t("simple.when.everyDay")
      : WEEK.filter((d) => hours.days.includes(d))
          .map((d) => t(DAY_KEY[d] as MessageKey))
          .join(", "));
  return (
    <>
      <SettingRow title={t("simple.when")}>
        <Select
          size="sm"
          label={t("simple.when")}
          value={hours ? "hours" : "always"}
          onValueChange={(v) => set({ hours: v === "hours" ? (hours ?? FIRST_HOURS) : undefined })}
          options={[
            { value: "always", label: t("simple.when.always") },
            { value: "hours", label: t("simple.when.hours") },
          ]}
        />
      </SettingRow>
      {hours && days && (
        <Note onOpen={() => open("behavior")} action={t("simple.change")}>
          {t("simple.when.days", { days, from: hours.from, to: hours.to })}
        </Note>
      )}
    </>
  );
}

function WebRow({ draft, set }: Pick<Props, "draft" | "set">) {
  const t = useT();
  const research = draft.research ?? CHANNEL_DEFAULTS.research;
  return (
    <SettingRow title={t("simple.web")} description={t(`simple.web.${research}`)}>
      <Switch
        size="sm"
        checked={research === "everyone"}
        onCheckedChange={(on) => set({ research: on ? "everyone" : "off" })}
        aria-label={t("simple.web")}
      />
    </SettingRow>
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

function BlockedRow({ channel }: { channel: ChannelInfo }) {
  const t = useT();
  const blocks = useBlocks(channel.id);
  useEffect(() => {
    void loadBlocks(channel.id);
  }, [channel.id]);
  const n = blocks?.length ?? 0;
  return (
    <Fold
      title={n ? `${t("simple.blocked")} · ${n}` : t("simple.blocked")}
      description={t(n ? "simple.blocked.hint" : "simple.blocked.none")}
      action={t(n ? "simple.see" : "card.block")}
    >
      <BlockedPane channel={channel} />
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
