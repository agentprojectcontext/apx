import type { PairingRequest } from "@apx/protocol";
import { newAccountLine } from "@apx/protocol/new-account";
import { Button, EmptyState, Icons, SearchField, SegmentedControl } from "@apx/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useChannels } from "../../data/channels.ts";
import { useData } from "../../data/state.ts";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { accountName } from "../accountName.ts";
import { type Blocked, loadBlocks, useBlocks } from "../blocks.ts";
import { isChannelKind } from "../kinds.ts";
import { Confirm } from "./Confirm.tsx";
import { AddContact, BlockForm, byPhone } from "./ContactForms.tsx";
import { ContactRow, WaitingRow } from "./ContactRow.tsx";
import type { ContactLine } from "./contactLines.ts";
import { contactLines } from "./contactLines.ts";
import { useSeen } from "./seen.ts";
import type { CardDraft, PaneProps } from "./types.ts";

type Props = Pick<PaneProps, "channel" | "leave"> & {
  /** The open contact's card as it stands, for the settings to save it or ask before losing it. */
  onCard(card: CardDraft | undefined): void;
  /** Opens where the account's hours are. */
  onHours(): void;
};

const NONE: Blocked = { blocks: [], covers: {} };

/**
 * Everyone on the account in one list: who waits for the owner's yes on top, then the rest with how they are answered,
 * and who is blocked, written to or not. A click opens what is set for them right there.
 */
export function ContactsPane({ channel, leave, onCard, onHours }: Props) {
  const t = useT();
  const persons = useChannels((s) => s.persons);
  const pairing = useChannels((s) => s.pairing);
  const threads = useData((s) => s.threads);
  const seen = useSeen(channel.id);
  const blocks = useBlocks(channel.id);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "blocked">("all");
  const [form, setForm] = useState<"add" | "block">();
  const [open, setOpen] = useState<string>();
  const [card, setCard] = useState<CardDraft>();
  const [next, setNext] = useState<{ key: string | undefined }>();
  useEffect(() => {
    void loadBlocks(channel.id);
  }, [channel.id]);
  const hold = (c: CardDraft | undefined) => {
    setCard(c);
    onCard(c);
  };
  const lines = useMemo(
    () =>
      contactLines({
        channel: channel.id,
        email: channel.type === "email",
        persons,
        seen,
        blocked: blocks ?? NONE,
        threads: Object.values(threads),
      }),
    [channel.id, channel.type, persons, seen, blocks, threads],
  );
  const requests = useMemo(() => pairing.filter((r) => r.channel === channel.id), [pairing, channel.id]);
  const q = query.trim().toLowerCase();
  const matches = (words: (string | undefined)[]) => !q || words.join(" ").toLowerCase().includes(q);
  const shown = lines.filter(
    (l) => matches([l.name, l.person?.nickname, l.address]) && (only === "all" || l.state === "blocked"),
  );
  const asked = only === "all" ? requests.filter((r) => matches([r.name, r.external_id])) : [];
  const waiting = shown.filter((l) => l.state === "waiting");
  const rest = shown.filter((l) => l.state !== "waiting");
  const blocked = lines.filter((l) => l.state === "blocked").length;
  const canBlock = !isChannelKind(channel.type) || newAccountLine(channel.type) !== "owner";
  const show = (key: string | undefined) => (card ? setNext({ key }) : setOpen(key));
  const row = (line: ContactLine) => (
    <ContactRow
      key={line.key}
      line={line}
      channel={channel}
      open={open === line.key}
      onOpen={(on) => show(on ? line.key : undefined)}
      onCard={hold}
      onHours={onHours}
      leave={leave}
    />
  );
  return (
    <>
      <div className="acct__tools">
        <SearchField
          size="sm"
          aria-label={t("acct.searchContacts")}
          placeholder={t("acct.searchContacts")}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        {canBlock && (
          <SegmentedControl
            size="sm"
            label={t("people.show")}
            value={only}
            onValueChange={(v) => setOnly(v === "blocked" ? "blocked" : "all")}
            options={[
              { value: "all", label: t("people.all") },
              { value: "blocked", label: blocked ? `${t("people.blocked")} · ${blocked}` : t("people.blocked") },
            ]}
          />
        )}
        <span className="acct__toolsdo">
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Icons.Plus size={14} />}
            aria-expanded={form === "add"}
            onClick={() => setForm((f) => (f === "add" ? undefined : "add"))}
          >
            {t("acct.addContact")}
          </Button>
          {canBlock && (
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Icons.Hand size={14} />}
              aria-expanded={form === "block"}
              onClick={() => setForm((f) => (f === "block" ? undefined : "block"))}
            >
              {t(byPhone(channel.type) ? "people.blockNumber" : "people.blockSomeone")}
            </Button>
          )}
        </span>
      </div>
      {form === "add" && (
        <AddContact channelId={channel.id} label={accountName(channel, t)} done={() => setForm(undefined)} />
      )}
      {form === "block" && <BlockForm channel={channel} done={() => setForm(undefined)} />}
      {asked.length + waiting.length > 0 && (
        <Group title="people.waiting">
          {asked.map((r: PairingRequest) => (
            <WaitingRow key={r.code} request={r} />
          ))}
          {waiting.map(row)}
        </Group>
      )}
      {rest.length > 0 && (
        <Group title={asked.length + waiting.length > 0 ? "people.rest" : undefined}>{rest.map(row)}</Group>
      )}
      {!shown.length && !asked.length && (
        <EmptyState variant="dashed" size="sm" icon={only === "blocked" ? <Icons.Hand /> : <Icons.Users />}>
          {t(q ? "res.noMatch" : only === "blocked" ? "acct.blocked.none" : "acct.noContacts")}
        </EmptyState>
      )}
      {next && (
        <Confirm
          title={t("acct.discardTitle")}
          body={t("people.discardBody")}
          yes={t("acct.discard")}
          onYes={() => {
            hold(undefined);
            setOpen(next.key);
            setNext(undefined);
          }}
          onClose={() => setNext(undefined)}
        />
      )}
    </>
  );
}

function Group({ title, children }: { title?: MessageKey | undefined; children: ReactNode }) {
  const t = useT();
  return (
    <section className="acct__people">
      {title && <h3 className="acct__peopletitle">{t(title)}</h3>}
      <ul aria-label={t(title ?? "acct.pane.contacts")}>{children}</ul>
    </section>
  );
}
