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
 * The replies waiting for the owner in one chat, each with the message it answers. They come and go with their notices,
 * wherever the owner decides (here, on Telegram or on the phone).
 */
export function useSuggested(thread: Thread | undefined, messages: Message[] | undefined) {
  const t = useT();
  const [list, setList] = useState<ContactSuggestion[]>([]);
  const id = thread?.id;
  const person = thread?.channel?.person_id;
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
    if (!id || !person) return setList([]);
    let live = true;
    client.call("contacts.suggestions.list", { person }).then(
      (r) => live && setList(r.suggestions.filter((s) => s.thread_id === id)),
      (e) => live && notify(t("error.channels", { error: errorText(e) })),
    );
    return () => {
      live = false;
    };
  }, [id, person, notices, count, asked]);
  const under = useMemo(() => {
    const by = new Map<string, ContactSuggestion[]>();
    const theirs = (messages ?? []).filter((m) => m.author.kind === "person");
    // Oldest first, each under the latest message with those words that is not taken by another.
    for (const s of [...list].reverse()) {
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

function wordsOf(m: Message): string {
  const text = m.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
  return receivedComment(text)?.body ?? text;
}

/** What the agent would answer to one message: it goes out only when the owner says so, as it is or edited. */
export function SuggestedReply(props: {
  suggestion: ContactSuggestion;
  channel: ChannelInfo;
  agentName: string;
  onDone(): void;
}) {
  const t = useT();
  const { suggestion: s, channel, agentName: agent } = props;
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState<"send" | "drop">();
  const editing = text !== undefined;
  const words = (text ?? s.text).trim();
  // Only Instagram's comments are public, and only it takes a separate key to answer them.
  const comments = channel.type === "instagram";
  const stuck = comments && channel.publishes === false;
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
          maxLength={comments ? 2200 : 4000}
          autoFocus
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />
      ) : (
        <p className={s.text ? "chan__draft-text" : "chan__draft-why"}>{s.text || s.error}</p>
      )}
      {stuck ? (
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
      ) : (
        comments && <p className="chan__draft-hint">{t("ch.draft.public")}</p>
      )}
      <div className="chan__draft-actions">
        {(s.text || editing) && (
          <Button
            size="sm"
            leadingIcon={<Icons.Send size={14} />}
            disabled={!words || stuck || busy !== undefined}
            loading={busy === "send"}
            onClick={() => void does("send")}
          >
            {t(comments ? "ch.draft.publish" : "ch.draft.send")}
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
