// The two forms over an account's contacts: someone added by hand, and somebody blocked before they write.
import type { ChannelInfo } from "@apx/protocol";
import { Button, Field, Input, Textarea } from "@apx/ui";
import { useState } from "react";
import { About } from "../../common/About.tsx";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { blockAddresses, splitAddresses } from "../blocks.ts";
import { CHANNEL_KINDS, isChannelKind } from "../kinds.ts";
import { addContact } from "./writes.ts";

/** A contact typed by hand: their name and their address on this account. */
export function AddContact({ channelId, label, done }: { channelId: string; label: string; done(): void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = name.trim().length > 0 && address.trim().length >= 3;
  const add = async () => {
    if (!ok) return;
    setBusy(true);
    const made = await addContact(channelId, name.trim(), address.trim());
    setBusy(false);
    if (made) done();
  };
  return (
    <div className="acct__add">
      <Field label={t("ch.name")}>
        {(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.currentTarget.value)} />}
      </Field>
      <Field
        label={t("acct.contactAddress", { channel: label })}
        hint={t("acct.contactAddressHint", { channel: label })}
      >
        {(id) => (
          <Input
            id={id}
            value={address}
            onChange={(e) => setAddress(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && void add()}
          />
        )}
      </Field>
      <div className="acct__addactions">
        <Button size="sm" variant="ghost" onClick={done}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" disabled={!ok} loading={busy} onClick={() => void add()}>
          {t("acct.addContact")}
        </Button>
      </div>
    </div>
  );
}

const PHONES = ["whatsapp", "signal", "sms", "imessage"];
/** Apps where someone may write without showing their number. */
const HIDES = ["whatsapp", "signal"];
const USERS = ["telegram", "discord", "twitch", "mattermost", "irc", "nextcloud"];
/** On these someone is a phone number. */
export const byPhone = (type: string): boolean => PHONES.includes(type);
/** What to type to name someone on this kind of channel. */
const how = (type: string): MessageKey =>
  byPhone(type)
    ? "acct.blocked.how.phone"
    : USERS.includes(type)
      ? "acct.blocked.how.user"
      : type === "email" || type === "slack"
        ? `acct.blocked.how.${type}`
        : "acct.blocked.how.id";

/** Blocks one or several, whether they wrote or not. */
export function BlockForm({ channel, done }: { channel: ChannelInfo; done(): void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [refused, setRefused] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const typed = splitAddresses(text);
  const block = async () => {
    setBusy(true);
    const left = await blockAddresses(channel.id, typed);
    setBusy(false);
    if (!left) return;
    if (!left.length) return done();
    // What could not be blocked stays in the box, to be fixed there.
    setText(left.join("\n"));
    setRefused(left);
  };
  const kind = isChannelKind(channel.type) ? t(CHANNEL_KINDS[channel.type].name) : channel.type;
  const title = t("acct.blocked.add");
  return (
    <div className="acct__add">
      <Field
        label={title}
        hint={`${t(how(channel.type), { channel: kind })} ${t("acct.blocked.each")}`}
        help={
          <About what={title}>
            {t("people.blockHelp")}
            {HIDES.includes(channel.type) ? ` ${t("acct.blocked.hidden")}` : ""}
          </About>
        }
        {...(refused.length ? { error: t("acct.blocked.refused", { list: refused.join(", ") }) } : {})}
      >
        {(id) => (
          <Textarea
            id={id}
            autoFocus
            rows={2}
            value={text}
            onChange={(e) => {
              setText(e.currentTarget.value);
              setRefused([]);
            }}
          />
        )}
      </Field>
      <div className="acct__addactions">
        <Button size="sm" variant="ghost" onClick={done}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" disabled={!typed.length} loading={busy} onClick={() => void block()}>
          {t("acct.blocked.do")}
        </Button>
      </div>
    </div>
  );
}
