import type { ChannelBlock, ChannelInfo } from "@apx/protocol";
import { Button, EmptyState, Field, Icons, Textarea } from "@apx/ui";
import { useEffect, useMemo, useState } from "react";
import { shortWhen } from "../../common/format.ts";
import { SearchSelect } from "../../common/pickers/SearchSelect.tsx";
import { useChannels } from "../../data/channels.ts";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { blockAddresses, loadBlocks, splitAddresses, unblock, useBlocks } from "../blocks.ts";
import { CHANNEL_KINDS, isChannelKind } from "../kinds.ts";
import { setPersonRole } from "../personWrites.ts";
import { accountPeople, useSeen } from "./seen.ts";

const PHONES = ["whatsapp", "signal", "sms", "imessage"];
/** Apps where someone may write without showing their number. */
const HIDES = ["whatsapp", "signal"];
const USERS = ["telegram", "discord", "twitch", "mattermost", "irc", "nextcloud"];
/** What to type to name someone on this kind of channel. */
const how = (type: string): MessageKey =>
  PHONES.includes(type)
    ? "acct.blocked.how.phone"
    : USERS.includes(type)
      ? "acct.blocked.how.user"
      : type === "email" || type === "slack"
        ? `acct.blocked.how.${type}`
        : "acct.blocked.how.id";

/** Who is blocked on the account: add one or paste several, see how much of theirs was dropped, let them in again. */
export function BlockedPane({ channel }: { channel: ChannelInfo }) {
  const t = useT();
  const blocks = useBlocks(channel.id);
  const [text, setText] = useState("");
  const [refused, setRefused] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadBlocks(channel.id);
  }, [channel.id]);
  const typed = splitAddresses(text);
  const add = async () => {
    setBusy(true);
    const left = await blockAddresses(channel.id, typed);
    setBusy(false);
    if (!left) return;
    // What could not be blocked stays in the box, to be fixed there.
    setText(left.join("\n"));
    setRefused(left);
  };
  const kind = isChannelKind(channel.type) ? t(CHANNEL_KINDS[channel.type].name) : channel.type;
  return (
    <>
      <PickWriter channel={channel.id} />
      <Field
        label={t("acct.blocked.add")}
        hint={`${t(how(channel.type), { channel: kind })} ${t("acct.blocked.each")}${HIDES.includes(channel.type) ? ` ${t("acct.blocked.hidden")}` : ""}`}
        {...(refused.length ? { error: t("acct.blocked.refused", { list: refused.join(", ") }) } : {})}
      >
        {(id) => (
          <Textarea
            id={id}
            rows={3}
            value={text}
            onChange={(e) => {
              setText(e.currentTarget.value);
              setRefused([]);
            }}
          />
        )}
      </Field>
      <div className="acct__blockdo">
        <Button size="sm" disabled={!typed.length} loading={busy} onClick={() => void add()}>
          {t("acct.blocked.do")}
        </Button>
      </div>
      {blocks?.length ? (
        <ul className="acct__blocks" aria-label={t("acct.pane.blocked")}>
          {blocks.map((b) => (
            <BlockLine key={b.id} block={b} channel={channel.id} />
          ))}
        </ul>
      ) : (
        blocks && (
          <EmptyState variant="dashed" size="sm" icon={<Icons.Hand />}>
            {t("acct.blocked.none")}
          </EmptyState>
        )
      )}
    </>
  );
}

/** Someone who already wrote, blocked by their name instead of their number or id. */
function PickWriter({ channel }: { channel: string }) {
  const t = useT();
  const persons = useChannels((s) => s.persons);
  const seen = useSeen(channel);
  const { people, options } = useMemo(() => {
    const { onFile, wroteOnly } = accountPeople(persons, seen, channel);
    const people = onFile.filter((p) => p.role === "contact");
    const at = (id: string) => people.find((p) => p.id === id)?.addresses.find((a) => a.channel === channel);
    return {
      people,
      options: [
        ...people.map((p) => ({ value: `p:${p.id}`, label: p.name, hint: at(p.id)?.external_id ?? "" })),
        ...wroteOnly.map((s) => ({ value: `a:${s.address}`, label: s.name || s.address, hint: s.address })),
      ],
    };
  }, [persons, seen, channel]);
  if (!options.length) return null;
  return (
    <div className="acct__blockpick">
      <SearchSelect
        size="sm"
        label={t("acct.blocked.pick")}
        placeholder={t("acct.blocked.pick")}
        searchPlaceholder={t("ch.search")}
        emptyLabel={t("pickers.noMatch")}
        value={null}
        options={options}
        onValueChange={(v) => {
          const person = people.find((p) => v === `p:${p.id}`);
          if (person) void setPersonRole(person, "blocked").then(() => loadBlocks(channel));
          else if (v) void blockAddresses(channel, [v.slice(2)]);
        }}
      />
    </div>
  );
}

function BlockLine({ block: b, channel }: { block: ChannelBlock; channel: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const when = b.last_dropped_at ? shortWhen(b.last_dropped_at) : "";
  return (
    <li className="acct__block">
      <span className="acct__blockwho">
        <span className="acct__blockname">{b.name ?? b.address}</span>
        <span className="acct__muted">
          {b.name ? `${b.address} · ` : ""}
          {b.dropped
            ? t(b.dropped === 1 ? "acct.blocked.dropped.one" : "acct.blocked.dropped.many", { n: b.dropped, when })
            : t("acct.blocked.quiet")}
        </span>
      </span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t("acct.blocked.undo", { name: b.name ?? b.address })}
        loading={busy}
        onClick={() => {
          setBusy(true);
          void unblock(channel, b.id).then(() => setBusy(false));
        }}
      >
        {t("tg.unblock")}
      </Button>
    </li>
  );
}
