// One of the owner's posts and everyone's comments on it: each with who wrote it and, right under it, the reply that
// waits for the owner or the one already published, then the comments that answer it, as Instagram hangs them. Nothing is
// written to the chat as a whole (DECISIONS.md#d-364).
import type { ChannelInfo, ContactSuggestion, Message, Thread } from "@apx/protocol";
import { commentTree, receivedComment } from "@apx/protocol/comment-block";
import { Button, IconButton, Icons, Skeleton, StickyScroll, Tag } from "@apx/ui";
import { useEffect, useMemo } from "react";
import { shortWhen } from "../common/format.ts";
import { loadThread, markRead } from "../data/actions.ts";
import { useChannels } from "../data/channels.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { nav } from "../shell/nav.ts";
import { KindIcon } from "./KindIcon.tsx";
import { isChannelKind } from "./kinds.ts";
import { DeliveryTicks } from "./MessageMarks.tsx";
import { PersonAvatar } from "./PersonAvatar.tsx";
import { initials } from "./people.ts";
import { MissingKey, SuggestedReply, useSuggested } from "./SuggestedReply.tsx";

const wordsOf = (m: Message) =>
  m.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();

export function PostChat({ thread, onBack }: { thread: Thread; onBack(): void }) {
  const t = useT();
  const channel = useChannels((s) => s.channels.find((c) => c.id === thread.channel?.id));
  const messages = useData((s) => s.messages[thread.id]);
  const load = useData((s) => s.threadLoad[thread.id]);
  const suggested = useSuggested(thread, messages);
  const post = thread.channel?.post;

  useEffect(() => {
    nav.set({ threadId: thread.id, panelThread: undefined, panelParent: undefined });
  }, [thread.id]);
  useEffect(() => {
    if (load == null) void loadThread(thread.id);
  }, [load, thread.id]);
  useEffect(() => {
    if (thread.unread > 0 && load === "ready") void markRead(thread.id);
  }, [thread, load]);

  const authors = useMemo(() => {
    const by = new Map<string, string>();
    for (const m of messages ?? [])
      if (m.author.kind === "person") by.set(receivedComment(wordsOf(m))?.id ?? m.id, m.author.name);
    return by;
  }, [messages]);
  const comments = useMemo(() => (messages ?? []).filter((m) => m.author.kind === "person"), [messages]);
  const { first, under } = useMemo(() => commentTree(comments, wordsOf), [comments]);
  if (!channel) return null;
  const byId = new Map((messages ?? []).map((m) => [m.id, m]));

  return (
    <section className="chan__chat" aria-label={thread.title}>
      <header className="chan__chathead is-post">
        <IconButton
          size="sm"
          className="chan__back"
          label={t("ch.back")}
          icon={<Icons.ArrowLeft size={14} />}
          onClick={onBack}
        />
        <span className="chan__avatar is-owner">
          {post?.kind === "Reel" ? <Icons.Film size={16} /> : <Icons.Image size={16} />}
        </span>
        <span className="chan__titles">
          <span className="chan__name">{thread.title}</span>
          <span className="chan__metaline">
            {isChannelKind(channel.type) && (
              <Tag>
                <KindIcon kind={channel.type} size={11} /> {channel.label}
              </Tag>
            )}
            <span className="chan__meta">
              {t(comments.length === 1 ? "ch.post.comments.one" : "ch.post.comments", { n: comments.length })}
            </span>
          </span>
        </span>
        {post?.link && (
          <Button
            size="sm"
            variant="ghost"
            className="chan__postlink"
            aria-label={t("ch.post.open")}
            leadingIcon={<Icons.ExternalLink size={14} />}
            onClick={() => window.open(post.link, "_blank", "noopener,noreferrer")}
          >
            <span className="chan__postlinktext">{t("ch.post.open")}</span>
          </Button>
        )}
      </header>
      {channel.publishes === false && (
        <div className="chan__postnote">
          <MissingKey channel={channel} />
        </div>
      )}
      <StickyScroll
        resetKey={thread.id}
        toBottomLabel={t("chat.toBottom")}
        className="chan__msgs"
        contentClassName="chan__comments"
      >
        {load !== "ready" && !messages ? (
          <Skeleton height={120} />
        ) : (
          first.map((m) => (
            <Comment
              key={m.id}
              m={m}
              suggested={suggested.of}
              under={(x) => under.get(x.id) ?? []}
              authors={authors}
              message={(id) => byId.get(id)}
              channel={channel}
              agentId={thread.agent_ids[0] ?? ""}
              onDone={() => {
                suggested.reload();
                void loadThread(thread.id);
              }}
            />
          ))
        )}
      </StickyScroll>
    </section>
  );
}

function Comment(props: {
  m: Message;
  /** The replies to one comment that wait or were published. */
  suggested(m: Message): ContactSuggestion[];
  /** The comment it hangs from: when it answers that one, its place says so. */
  on?: string | undefined;
  /** The comments shown under one. */
  under(m: Message): Message[];
  /** Who wrote each comment, by its id. */
  authors: ReadonlyMap<string, string>;
  message(id: string): Message | undefined;
  channel: ChannelInfo;
  agentId: string;
  onDone(): void;
}) {
  const t = useT();
  const agents = useShownAgents();
  const { m, authors, channel } = props;
  const replies = props.suggested(m);
  const answers = props.under(m);
  const said = wordsOf(m);
  const c = receivedComment(said);
  const name = m.author.kind === "person" ? m.author.name : "";
  const to = c?.parent ? authors.get(c.parent) : undefined;
  const nameOf = (id: string) => agents[id]?.name ?? id;
  const published = replies.flatMap((s) => (s.message_id ? (props.message(s.message_id) ?? []) : []));
  const waiting = replies.filter((s) => s.state === "pending");
  return (
    <article className="chan__comment" aria-label={t("ch.post.by", { name })}>
      <PersonAvatar personId={m.author.kind === "person" ? m.author.id : undefined} fallback={initials(name)} />
      <div className="chan__commentmain">
        <p className="chan__commenttop">
          <span className="chan__rowname">{name}</span>
          <span className="chan__rowtime">{shortWhen(m.created_at)}</span>
        </p>
        {c?.parent && c.parent !== props.on && (
          <p className="chan__commentto">
            <Icons.Reply size={12} /> {to ? t("ch.post.replyTo", { name: to }) : t("ch.post.replyToOther")}
          </p>
        )}
        <p className="chan__commenttext">{c?.body ?? said}</p>
        {(published.length > 0 || waiting.length > 0 || answers.length > 0) && (
          <div className="chan__replies">
            {published.map((r) => (
              <div key={r.id} className="chan__published">
                <p className="chan__commenttop">
                  <span className="chan__rowname">{r.author.kind === "agent" ? nameOf(r.author.id) : t("ch.you")}</span>
                  <span className="chan__rowtime">{shortWhen(r.created_at)}</span>
                  {r.delivery && <DeliveryTicks state={r.delivery} />}
                </p>
                <p className="chan__commenttext">{wordsOf(r)}</p>
              </div>
            ))}
            {waiting.map((s) => (
              <SuggestedReply
                key={s.id}
                inPost
                suggestion={s}
                channel={channel}
                agentName={nameOf(props.agentId)}
                onDone={props.onDone}
              />
            ))}
            {answers.map((a) => (
              <Comment key={a.id} {...props} m={a} on={c?.id} />
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
