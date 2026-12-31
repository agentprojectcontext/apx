import "../../styles/screens.css";
import "./AccountDialog.css";
import type { ChannelInfo } from "@apx/protocol";
import { Button, Dialog, Icons, Kbd, Menu, NavItem } from "@apx/ui";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { MOD } from "../../common/modKey.ts";
import { SectionHead } from "../../config/SectionHead.tsx";
import { type ChannelDraft, channelNow, draftOf, saveChannel, useChannels } from "../../data/channels.ts";
import { useShownAgents } from "../../data/state.ts";
import { type MessageKey, usePack, useT } from "../../i18n/index.ts";
import { LAYOUT } from "../../shell/layout.ts";
import { type AccountEdit, go, type AccountPane as Pane, useNav } from "../../shell/nav.ts";
import { AdvancedSwitch, useStartsSimple } from "../AdvancedSwitch.tsx";
import { accountLine } from "../accountMenu.tsx";
import { accountName } from "../accountName.ts";
import { answerNames } from "../answerers.ts";
import { useAccountCounts } from "../counts.ts";
import { KindTile } from "../KindIcon.tsx";
import { CHANNEL_KINDS, type ChannelKind, hasComments, isChannelKind, isRoomsKind, roomsWord } from "../kinds.ts";
import { AccountPane } from "./AccountPane.tsx";
import { ActivityPane } from "./ActivityPane.tsx";
import { forgetChanges, openedWith } from "./answerer.ts";
import { BehaviorPane } from "./BehaviorPane.tsx";
import { CommentsPane } from "./CommentsPane.tsx";
import { Confirm } from "./Confirm.tsx";
import { ContactsPane } from "./ContactsPane.tsx";
import { accountPeople } from "./contactLines.ts";
import { drafted, keptAfter, withEdit } from "./draft.ts";
import { KindPicker, NewChannel } from "./NewChannel.tsx";
import { useFreshChannels } from "./polling.ts";
import { RoomsSection } from "./RoomsPane.tsx";
import { clearRemoveAsk, removeAsked } from "./removeAsk.ts";
import { SimpleAccount } from "./SimpleAccount.tsx";
import { hasStickersPane, StickersPane } from "./StickersPane.tsx";
import { loadSeen, useSeen } from "./seen.ts";
import type { CardDraft, PaneProps } from "./types.ts";

// The dialog portals outside .shell, so it gets its sizes here instead of the --shell-* variables.
const SIZE = {
  width: `min(${LAYOUT.configW}px, calc(100vw - 64px))`,
  height: `min(${LAYOUT.configH}px, calc(100vh - 64px))`,
  "--config-nav-w": `${LAYOUT.configNavW}px`,
} as CSSProperties;

/** The parts the simple settings have too: the rest open among all of them. */
const isSimple = (pane: Pane) => pane === "account" || pane === "contacts";

const GROUPS: { label: MessageKey; panes: { id: Pane; icon: ReactNode }[] }[] = [
  {
    label: "acct.group.general",
    panes: [
      { id: "account", icon: <Icons.Settings /> },
      { id: "behavior", icon: <Icons.ListChecks /> },
      { id: "stickers", icon: <Icons.Sparkles /> },
      { id: "rooms", icon: <Icons.Hash /> },
    ],
  },
  {
    label: "acct.group.people",
    panes: [{ id: "contacts", icon: <Icons.Users /> }],
  },
  { label: "acct.group.record", panes: [{ id: "activity", icon: <Icons.Activity /> }] },
];

const LEAD: Record<Pane, MessageKey> = {
  account: "acct.lead.account",
  behavior: "acct.lead.behavior",
  stickers: "acct.lead.stickers",
  rooms: "acct.lead.rooms",
  contacts: "acct.lead.contacts",
  activity: "acct.lead.activity",
};

/** "New channel" and an account's settings, whichever is open. */
export function ChannelDialogs() {
  const pick = useNav((s) => s.channelPick);
  const edit = useNav((s) => s.channelEdit);
  return (
    <>
      {pick && <WithStrings key="pick" />}
      {edit && <WithStrings key={`${edit.kind}:${edit.id ?? "new"}`} edit={edit} />}
    </>
  );
}

/** An account's settings, or only the question to disconnect it when "Disconnect" was picked in its menu. */
function AccountOrRemove({ edit, id }: { edit: AccountEdit; id: string }) {
  const t = useT();
  const [removing] = useState(() => removeAsked(id));
  useEffect(() => clearRemoveAsk(), []);
  const channel = useChannels((s) => s.channels.find((c) => c.id === id));
  if (!removing || !channel) return <AccountDialog edit={edit} id={id} />;
  return (
    <Confirm
      danger
      title={t("acct.removeTitle", { name: accountName(channel, t) })}
      body={t("acct.removeBody")}
      yes={t("acct.disconnect")}
      onYes={() => void saveChannel(channel.id, null).then(() => go.closeChannelDialogs())}
      onClose={() => go.closeChannelDialogs()}
    />
  );
}

/** The dialog asked for, once its strings are here: a moment on the first open. */
function WithStrings({ edit }: { edit?: AccountEdit }) {
  if (!usePack("account")) return null;
  if (!edit) return <KindPicker />;
  return edit.id ? <AccountOrRemove edit={edit} id={edit.id} /> : <NewChannel kind={edit.kind} />;
}

/**
 * One account's settings, saved together with Save: the few things most people change, or all of them in parts listed
 * on the left. Asked for one of its parts, it opens there.
 */
function AccountDialog({ edit, id }: { edit: AccountEdit; id: string }) {
  const t = useT();
  const channels = useChannels((s) => s.channels);
  const agents = useShownAgents();
  const counts = useAccountCounts();
  // It opens on the few things most people change; a part that is only among all the settings opens there.
  const [advanced, setAdvanced] = useState(!isSimple(edit.pane));
  useStartsSimple();
  const [pane, setPane] = useState<Pane>(edit.pane);
  const [edits, setEdits] = useState<Partial<ChannelDraft>>({});
  // A contact's card open in the list with something not saved: Save keeps it too, and leaving asks first.
  const [card, setCard] = useState<CardDraft>();
  const [asking, setAsking] = useState<"leave" | "remove">();
  const [leaveTo, setLeaveTo] = useState<() => void>();
  useEffect(() => {
    setPane(edit.pane);
    if (!isSimple(edit.pane)) setAdvanced(true);
  }, [edit.pane]);
  const channel = channels.find((c) => c.id === id);
  useFreshChannels(channel?.status === "starting");
  const known = Boolean(channel);
  useEffect(() => {
    const now = known ? channelNow(id) : undefined;
    if (now) openedWith(now);
    return () => forgetChanges(id);
  }, [id, known]);

  const base = channel ? draftOf(channel) : undefined;
  const draft: ChannelDraft | undefined = base && drafted(base, edits);
  const changed = Object.entries(edits).some(
    ([k]) => JSON.stringify(draft?.[k as keyof ChannelDraft]) !== JSON.stringify(base?.[k as keyof ChannelDraft]),
  );
  const set = (patch: Partial<ChannelDraft>) => setEdits((e) => (base ? withEdit(e, patch, base) : e));
  const dirty = changed || card !== undefined;
  const save = async (secret?: string) => {
    if (!draft || (card && !(await card.save()))) return false;
    if (!changed && !secret) return true;
    const sent = edits;
    const label = draft.label?.trim();
    const { label: _typed, ...rest } = draft;
    const ok = await saveChannel(id, label ? { ...rest, label } : rest, secret);
    // Only what went out is saved: an edit made while the save was on its way stays unsaved.
    if (ok) setEdits((now) => keptAfter(now, sent));
    return ok;
  };
  const close = () => go.closeChannelDialogs();
  const ask = (unsaved: boolean, then: () => void) => {
    if (unsaved) {
      setLeaveTo(() => then);
      setAsking("leave");
      return;
    }
    then();
  };
  const leave = (then: () => void) => ask(dirty, then);
  /** Another part of the same settings: only a contact's card would be lost. */
  const show = (p: Pane, all = advanced) =>
    ask(card !== undefined, () => {
      setPane(p);
      setAdvanced(all);
    });
  const drop = () => {
    setEdits({});
    card?.discard();
    setCard(undefined);
  };
  // ⌘S saves, as in the editors.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty) void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The same name as in the lists and the sidebar.
  const shownName = channel ? accountName(channel, t) : t(CHANNEL_KINDS[edit.kind].name);
  const paneProps: PaneProps | undefined =
    channel && draft ? { channel, draft, set, leave, saveNow: (secret) => save(secret) } : undefined;
  const panes = GROUPS.map((g) => ({
    ...g,
    panes: g.panes.filter(
      (p) => (p.id !== "rooms" || isRoomsKind(edit.kind)) && (p.id !== "stickers" || hasStickersPane(edit.kind)),
    ),
  }));
  const trailing = (p: Pane): ReactNode => {
    if (!channel) return undefined;
    const c = counts.get(channel.id);
    if (p === "account") return t(`tg.status.${channel.enabled ? channel.status : "off"}`);
    if (p === "behavior") return answerNames({ ...(draft ?? channel), type: channel.type }, agents);
    if (p === "rooms") return (!hasComments(edit.kind) && channel.rooms?.rooms.length) || undefined;
    if (p === "contacts" && c?.waiting)
      return t(c.waiting === 1 ? "people.wait.one" : "people.wait.other", { n: c.waiting });
    return undefined;
  };
  const seen = useSeen(channel?.id ?? "");
  useEffect(() => {
    if (channel?.id) void loadSeen(channel.id);
  }, [channel?.id]);
  const contactsCount = useChannels((s) => {
    if (!channel) return 0;
    const { onFile, wroteOnly } = accountPeople(s.persons, seen, channel.id);
    return onFile.length + wroteOnly.length;
  });
  const mine = useChannels((s) =>
    s.persons.some((p) => p.role === "owner" && p.addresses.some((a) => a.channel === id)),
  );
  // Mail has senders. The rooms part takes the platform's own word: Groups on WhatsApp, Spaces on Google Chat, Channels on Discord.
  const word = hasComments(edit.kind) ? "comments" : roomsWord(edit.kind);
  const paneLabel = (p: Pane): string =>
    t(
      p === "rooms"
        ? `acct.pane.${word}`
        : p === "contacts" && edit.kind === "email"
          ? "acct.pane.senders"
          : `acct.pane.${p}`,
    );
  const paneIcon = (p: { id: Pane; icon: ReactNode }): ReactNode =>
    p.id !== "rooms" || word === "rooms" || word === "spaces" ? (
      p.icon
    ) : word === "comments" ? (
      <Icons.MessageCircle />
    ) : (
      <Icons.MessagesSquare />
    );

  const done = () => void (dirty ? save().then((ok) => ok && close()) : close());
  const toggle = <AdvancedSwitch on={advanced} onChange={setAdvanced} ask={(then) => ask(card !== undefined, then)} />;
  const head = (
    <Head
      channel={channel}
      title={shownName}
      sub={channel ? accountLine(channel, t) : ""}
      kind={edit.kind}
      onSwitch={(c) => {
        const kind = c.type;
        if (isChannelKind(kind)) leave(() => go.channelSettings(kind, c.id, advanced ? pane : "account"));
      }}
    />
  );

  return (
    <Dialog
      bare
      size={advanced ? "xl" : "lg"}
      title={shownName}
      closeLabel={t("common.close")}
      open
      onOpenChange={(o) => !o && leave(close)}
      className={advanced ? "config acct" : "acct acct--simple"}
      {...(advanced ? { style: SIZE } : {})}
    >
      {!advanced ? (
        <>
          {head}
          <div className="acct__simplebody">
            {paneProps && pane === "contacts" ? (
              <>
                <div className="acct__back">
                  <Button
                    size="sm"
                    variant="ghost"
                    leadingIcon={<Icons.ChevronLeft size={14} />}
                    onClick={() => show("account")}
                  >
                    {t("common.back")}
                  </Button>
                  <span>{paneLabel("contacts")}</span>
                </div>
                <ContactsPane {...paneProps} onCard={setCard} onHours={() => show("account")} />
              </>
            ) : paneProps ? (
              <SimpleAccount
                kind={edit.kind}
                {...paneProps}
                people={contactsCount - (mine ? 1 : 0)}
                waiting={counts.get(id)?.waiting ?? 0}
                open={(p) => show(p, !isSimple(p) || p === "account")}
              />
            ) : null}
          </div>
          <footer className="acct__foot">
            {toggle}
            <span className="acct__state">{dirty && t("acct.unsaved")}</span>
            <Button className="acct__done" onClick={done}>
              {t("common.done")}
            </Button>
          </footer>
        </>
      ) : (
        <>
          <div className="acct__side">
            {head}
            <nav className="config__nav" aria-label={t("ch.settings")}>
              {panes.map((g) => (
                <div key={g.label} className="config__group">
                  <div className="config__grouplabel">{t(g.label)}</div>
                  {g.panes.map((p) => (
                    <NavItem
                      key={p.id}
                      className="config__navitem"
                      icon={paneIcon(p)}
                      label={paneLabel(p.id)}
                      count={p.id === "contacts" ? contactsCount : undefined}
                      trailing={<span className="acct__trail">{trailing(p.id)}</span>}
                      active={pane === p.id}
                      onClick={() => show(p.id)}
                    />
                  ))}
                </div>
              ))}
            </nav>
          </div>
          <div className="acct__main">
            <div className="config__content">
              <div className="config__inner">
                <SectionHead title={paneLabel(pane)} lead={t(pane === "rooms" ? `acct.lead.${word}` : LEAD[pane])} />
                {paneProps && (
                  <PaneOf
                    pane={pane}
                    kind={edit.kind}
                    onRemove={() => setAsking("remove")}
                    onCard={setCard}
                    onHours={() => show("behavior")}
                    onToken={() => show("account")}
                    {...paneProps}
                  />
                )}
              </div>
            </div>
            <footer className="acct__foot">
              {toggle}
              <span className="acct__state">{dirty ? t("acct.unsaved") : t("acct.saved")}</span>
              <Button variant="ghost" disabled={!dirty} onClick={drop}>
                {t("acct.discard")}
              </Button>
              <Button
                variant="secondary"
                disabled={!dirty}
                onClick={() => void save()}
                trailingIcon={<Kbd keys={[MOD, "S"]} />}
              >
                {t("common.save")}
              </Button>
              <Button onClick={done}>{t("acct.saveClose")}</Button>
            </footer>
          </div>
        </>
      )}
      {asking === "leave" && (
        <Confirm
          title={t("acct.discardTitle")}
          body={t("acct.discardBody")}
          yes={t("acct.discard")}
          onYes={() => {
            setAsking(undefined);
            drop();
            leaveTo?.();
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
      {asking === "remove" && channel && (
        <Confirm
          danger
          title={t("acct.removeTitle", { name: accountName(channel, t) })}
          body={t("acct.removeBody")}
          yes={t("acct.disconnect")}
          onYes={() => {
            setAsking(undefined);
            void saveChannel(channel.id, null).then((ok) => ok && close());
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
    </Dialog>
  );
}

/** One part of the full settings. */
function PaneOf({
  pane,
  kind,
  onRemove,
  onCard,
  onHours,
  onToken,
  ...props
}: PaneProps & {
  pane: Pane;
  kind: ChannelKind;
  onRemove(): void;
  onCard(card: CardDraft | undefined): void;
  onHours(): void;
  onToken(): void;
}) {
  const { channel, draft, set } = props;
  if (pane === "account") return <AccountPane kind={kind} onRemove={onRemove} {...props} />;
  if (pane === "behavior") return <BehaviorPane {...props} />;
  if (pane === "stickers") return <StickersPane {...props} />;
  if (pane === "rooms" && hasComments(kind)) return <CommentsPane {...props} onToken={onToken} />;
  if (pane === "rooms")
    return isRoomsKind(kind) ? (
      <RoomsSection
        channel={{ ...channel, ...(draft.rooms ? { rooms: draft.rooms } : {}) }}
        kind={kind}
        ownLine={kind === "whatsapp" && draft.self_owner === true}
        accountOwnerOnly={draft.owner_only === true}
        save={async (rooms) => set({ rooms })}
      />
    ) : null;
  if (pane === "contacts") return <ContactsPane {...props} onCard={onCard} onHours={onHours} />;
  return <ActivityPane channel={channel} />;
}

/** Which account the dialog shows: its app, name and line; the name opens the others to switch to. */
function Head({
  channel,
  title,
  sub,
  kind,
  onSwitch,
}: {
  channel: ChannelInfo | undefined;
  title: string;
  sub: string;
  kind: keyof typeof CHANNEL_KINDS;
  onSwitch(c: ChannelInfo): void;
}) {
  const t = useT();
  const channels = useChannels((s) => s.channels);
  const titles = (
    <span className="acct__titles">
      <span className="acct__title">{title}</span>
      <span className="acct__headsub">{sub}</span>
    </span>
  );
  return (
    <div className="acct__head">
      <span className="chs__tile">
        <KindTile kind={kind} size={22} />
      </span>
      {channels.length > 1 ? (
        <Menu
          align="start"
          trigger={
            // ui: the menu opens from the account's name and line, two lines no kit button holds.
            <button type="button" className="acct__switch" aria-label={t("chs.switch")}>
              {titles}
              <Icons.ChevronDown size={14} />
            </button>
          }
          items={[
            { type: "label" as const, label: t("chs.accounts") },
            ...channels.map((c) => ({
              label: accountName(c, t),
              icon: isChannelKind(c.type) ? <KindTile kind={c.type} size={14} /> : <Icons.Send />,
              checked: c.id === channel?.id,
              onSelect: () => onSwitch(c),
            })),
          ]}
        />
      ) : (
        titles
      )}
    </div>
  );
}
