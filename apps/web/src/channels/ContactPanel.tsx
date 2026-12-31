import type { ChannelInfo, Person } from "@apx/protocol";
import { Button, Icons, Switch, Tooltip } from "@apx/ui";
import { useEffect, useState } from "react";
import { About } from "../common/About.tsx";
import { useChannels } from "../data/channels.ts";
import { notify } from "../data/notices.ts";
import { usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { AdvancedSwitch, useAdvancedView, useStartsSimple } from "./AdvancedSwitch.tsx";
import { forgetChanges } from "./account/answerer.ts";
import { ChatCard } from "./ChatCard.tsx";
import { ContactFields } from "./ContactFields.tsx";
import { useContactDraft } from "./contactDraft.ts";
import { hasComments, isChannelKind } from "./kinds.ts";
import { PersonAvatar } from "./PersonAvatar.tsx";
import { initials } from "./people.ts";
import { claimAddress, setPersonRole } from "./personWrites.ts";
import { ownerOn } from "./StartRows.tsx";

/** A contact's card beside their chat: who they are, then what the owner sets for them, kept with Save. */
export function ContactPanel({
  person,
  channel,
  onClose,
}: {
  person: Person;
  /** The account this card is opened on: who answers them and what their chat follows when nothing is set. */
  channel: ChannelInfo;
  onClose(): void;
}) {
  const t = useT();
  const words = usePack("account");
  const advanced = useAdvancedView();
  useStartsSimple();
  const form = useContactDraft(person, channel);
  useEffect(() => () => forgetChanges(channel.id), [channel.id]);
  const kind = channel.type;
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
            <Button
              size="sm"
              disabled={!form.dirty || !form.d.name.trim()}
              loading={form.busy}
              onClick={() => void form.save().then((ok) => ok && notify(t("ch.saved"), "info"))}
            >
              {t("common.save")}
            </Button>
          </Tooltip>
        </>
      }
    >
      {words && (
        <>
          <ContactFields
            person={person}
            channel={channel}
            form={form}
            advanced={advanced}
            onAccount={() =>
              isChannelKind(kind) && go.channelSettings(kind, channel.id, advanced ? "behavior" : "account")
            }
          />
          {channel.type !== "email" && <BlockSwitch person={person} />}
        </>
      )}
      {!hasComments(channel.type) && <ItsMine person={person} onDone={onClose} />}
    </ChatCard>
  );
}

/** Blocking keeps out all they send, on every account with their address; it applies at once. */
function BlockSwitch({ person }: { person: Person }) {
  const t = useT();
  const [blocking, setBlocking] = useState<boolean>();
  return (
    <div className="chan__block">
      <span>
        {t("tg.role.blocked")} <About what={t("tg.role.blocked")}>{t("ch.blockHint")}</About>
      </span>
      <Switch
        size="sm"
        aria-label={t("tg.role.blocked")}
        checked={blocking ?? person.role === "blocked"}
        onCheckedChange={(on) => {
          setBlocking(on);
          void setPersonRole(person, on ? "blocked" : "contact").then(() => setBlocking(undefined));
        }}
      />
    </div>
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
