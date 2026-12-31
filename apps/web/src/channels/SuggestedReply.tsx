import type { ChannelInfo, ContactSuggestion, Message, Thread } from "@apx/protocol";
import { receivedComment } from "@apx/protocol/comment-block";
import { Button, Icons, Textarea } from "@apx/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useAttention } from "../data/notifications.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { isChannelKind } from "./kinds.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The replies waiting for the owner in one chat, each with the message it answers; among a post's comments, those
 * already decided too, so a published one stays under its comment. They come and go with their notices, wherever the
 * owner decides (here, on Telegram or on the phone).
 */
export function useSuggested(thread: Thread | undefined, messages: Message[] | undefined) {
  const t = useT();
  const [list, setList] = useState<ContactSuggestion[]>([]);
  const id = thread?.id;
  const person = thread?.channel?.person_id;
  const post = Boolean(thread?.channel?.post);
  const notices = useAttention((s) =>
    Object.values(s.items)
      .filter((n) => n.thread_id === id && n.ref?.startsWith("suggestion:"))
      .map((n) => `${n.id}${n.read_at ?? ""}`)
      .sort()
      .join(),
  );
  const count = messages?.length ?? 0;
  const [asked, setAsked] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when its notices or its messages change
  useEffect(() => {
    if (!id || !(person || post)) return setList([]);
    let live = true;
    const which = post ? ({ thread: id, state: "all", limit: 200 } as const) : { person };
    client.call("contacts.suggestions.list", which).then(
      (r) => live && setList(r.suggestions.filter((s) => s.thread_id === id)),
      (e) => live && notify(t("error.channels", { error: errorText(e) })),
    );
    return () => {
      live = false;
    };
  }, [id, person, post, notices, count, asked]);
  const under = useMemo(() => {
    const by = new Map<string, ContactSuggestion[]>();
    const theirs = (messages ?? []).filter((m) => m.author.kind === "person");
    // Oldest first, each under the latest message with those words that is not taken by another.
    for (const s of [...list].reverse()) {
      if (s.comment) {
        const its = theirs.find((x) => commentOf(x)?.id === s.comment);
        if (its) by.set(its.id, [...(by.get(its.id) ?? []), s]);
        continue;
      }
      const said = s.said.at(-1);
      const m =
        theirs.find((x) => !by.has(x.id) && x.created_at <= s.created_at && wordsOf(x) === said) ?? theirs.at(-1);
      if (m) by.set(m.id, [...(by.get(m.id) ?? []), s]);
    }
    return by;
  }, [list, messages]);
  return {
    of: (m: Message) => under.get(m.id) ?? [],
    reload: useCallback(() => setAsked((n) => n + 1), []),
  };
}

/** How many replies wait for the owner in each chat of an account; read again when one of its chats moves. */
export function useWaitingReplies(channelId: string | undefined, threads: Record<string, Thread>) {
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());
  const notices = useAttention((s) => (channelId ? Object.values(s.items).filter((n) => n.read_at).length : 0));
  const moved = Object.values(threads)
    .filter((th) => channelId && th.channel?.id === channelId)
    .map((th) => th.updated_at)
    .sort()
    .at(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when its chats or its notices change
  useEffect(() => {
    if (!channelId) return setCounts(new Map());
    let live = true;
    client.call("contacts.suggestions.list", { limit: 200 }).then(
      (r) => {
        const by = new Map<string, number>();
        for (const s of r.suggestions) if (s.channel === channelId) by.set(s.thread_id, (by.get(s.thread_id) ?? 0) + 1);
        if (live) setCounts(by);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [channelId, moved, notices]);
  return counts;
}

const wordsOf = (m: Message): string =>
  m.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
const commentOf = (m: Message) => receivedComment(wordsOf(m));

/** Nothing can be published from here yet: what is missing, and where it goes. */
export function MissingKey({ channel }: { channel: ChannelInfo }) {
  const t = useT();
  return (
    <p className="chan__draft-hint">
      {t("ch.draft.noToken")}{" "}
      <Button
        size="sm"
        variant="link"
        onClick={() => isChannelKind(channel.type) && go.channelSettings(channel.type, channel.id, "account")}
      >
        {t("ch.draft.addToken")}
      </Button>
    </p>
  );
}

/** What the agent would answer to one message: it goes out only when the owner says so, as it is or edited. */
export function SuggestedReply(props: {
  suggestion: ContactSuggestion;
  channel: ChannelInfo;
  agentName: string;
  /** Under a public comment, in its post's chat: it is published there. */
  inPost?: boolean;
  onDone(): void;
}) {
  const t = useT();
  const { suggestion: s, channel, agentName: agent } = props;
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState<"send" | "drop">();
  const editing = text !== undefined;
  const words = (text ?? s.text).trim();
  // A public comment's reply is short, and takes a separate key to publish.
  const stuck = props.inPost && channel.publishes === false;
  const does = async (what: "send" | "drop") => {
    setBusy(what);
    try {
      if (what === "drop") await client.call("contacts.suggestions.discard", { id: s.id });
      else {
        const { delivery } = await client.call("contacts.suggestions.send", {
          id: s.id,
          ...(editing ? { text: words } : {}),
        });
        if (delivery.error) notify(t("error.channels", { error: delivery.error }));
      }
    } catch (e) {
      notify(t("error.channels", { error: errorText(e) }));
    }
    setBusy(undefined);
    props.onDone();
  };
  const title = t(s.text ? "ch.draft.title" : "ch.draft.none", { agent });
  return (
    <section className="chan__draft" aria-label={title}>
      <p className="chan__draft-title">
        <Icons.Sparkles size={14} />
        {title}
      </p>
      {editing ? (
        <Textarea
          aria-label={t("ch.draft.label")}
          rows={3}
          maxLength={props.inPost ? 2200 : 4000}
          autoFocus
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />
      ) : (
        <p className={s.text ? "chan__draft-text" : "chan__draft-why"}>{s.text || s.error}</p>
      )}
      <div className="chan__draft-actions">
        {(s.text || editing) && (
          <Button
            size="sm"
            leadingIcon={<Icons.Send size={14} />}
            disabled={!words || Boolean(stuck) || busy !== undefined}
            loading={busy === "send"}
            onClick={() => void does("send")}
          >
            {t(props.inPost ? "ch.draft.publish" : "ch.draft.send")}
          </Button>
        )}
        {editing ? (
          <Button size="sm" variant="ghost" onClick={() => setText(undefined)}>
            {t("common.cancel")}
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Icons.Pencil size={14} />}
              onClick={() => setText(s.text)}
            >
              {t(s.text ? "ch.draft.edit" : "ch.draft.write")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy !== undefined}
              loading={busy === "drop"}
              onClick={() => void does("drop")}
            >
              {t("ch.draft.drop")}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
