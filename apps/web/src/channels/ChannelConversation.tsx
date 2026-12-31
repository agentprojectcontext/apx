import type { ChannelInfo, Message, Person, Thread } from "@apx/protocol";
import { receivedComment } from "@apx/protocol/comment-block";
import { receivedMail } from "@apx/protocol/email-block";
import {
  Button,
  Composer,
  EmptyState,
  IconButton,
  Icons,
  SegmentedControl,
  Skeleton,
  StickyScroll,
  Tag,
  Tooltip,
} from "@apx/ui";
import { Fragment, Suspense, useEffect, useRef, useState } from "react";
import { FilePart } from "../chat/parts/FilePart.tsx";
import { AudioPart } from "../chat/parts/lazyAudio.tsx";
import { bubbleFiles, mediaBlocks, withoutFilesNote } from "../chat/parts/mediaGroups.ts";
import { shortWhen } from "../common/format.ts";
import { loadThread, markRead, send } from "../data/actions.ts";
import { openContactChat, type PresenceState, recoverFiles, sendDirect } from "../data/channels.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { EmailCard, InputPart, MediaGroup, ReceivedMail, StepTasks, SubthreadPart } from "../lazy.ts";
import { go, nav } from "../shell/nav.ts";
import { stepTasks } from "../tasks/taskLists.ts";
import { chatAgentId } from "./answerers.ts";
import { addressText, ContactFace } from "./ContactRow.tsx";
import { FailedAnswer } from "./FailedAnswer.tsx";
import { ContactFlags, useContactFlags } from "./flags.tsx";
import { KindIcon } from "./KindIcon.tsx";
import { CHANNEL_KINDS } from "./kinds.ts";
import { DeliveryTicks, ReactionList } from "./MessageMarks.tsx";
import { RELATION_KEY } from "./people.ts";
import { SuggestedReply, useSuggested } from "./SuggestedReply.tsx";
import { isSignal } from "./signal.ts";

/** What a file that never arrived left in its message (the core asks for it again: channels.recover). */
const LOST_FILE =
  /\[(?:(?:photo|video|file|sticker) — APX cannot read this kind of message yet|attachment could not be downloaded: [^\]\n]*)\]/;

/**
 * The chat with one contact. Their words on the left; what was sent to them (by the agent or by the owner) on the
 * right, with how far it got; what the agent did (a request it passed on) as a quiet note in the middle. Below, the
 * owner picks: tell the agent what to answer, or write to them directly. A saved contact with no chat yet shows an
 * empty one: the first words make it.
 */
export function ChannelConversation(props: {
  thread: Thread | undefined;
  person: Person | undefined;
  presence: PresenceState | undefined;
  channel: ChannelInfo;
  card: boolean;
  onToggleCard(): void;
  onBack(): void;
  /** Where a chat made for a contact who had none opens: by default, picked in its channel's list. */
  onOpened?(threadId: string): void;
}) {
  const t = useT();
  const { thread, person, channel } = props;
  const threadId = thread?.id ?? "";
  const messages = useData((s) => s.messages[threadId]);
  const load = useData((s) => s.threadLoad[threadId]);
  const agentId = chatAgentId(channel, person, thread);
  const agents = useShownAgents();
  const agent = agents[agentId];
  const [mode, setMode] = useState("agent");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const box = useRef<HTMLElement>(null);
  const name = person?.name ?? thread?.title ?? "";
  const agentName = agent?.name ?? agentId;
  const channelLabel = t("chat.viaChannel", { channel: t(CHANNEL_KINDS[channel.type].name) });

  useEffect(() => {
    nav.set({ threadId: threadId || undefined, panelThread: undefined, panelParent: undefined });
  }, [threadId]);
  useEffect(() => {
    if (threadId && load == null) void loadThread(threadId);
  }, [load, threadId]);
  useEffect(() => {
    if (thread && thread.unread > 0 && load === "ready") void markRead(thread.id);
  }, [thread, load]);
  const count = messages?.length ?? 0;
  const suggested = useSuggested(thread, messages);

  const submit = async () => {
    const words = text.trim();
    if (!words) return;
    setBusy(true);
    let id = thread?.id;
    // A contact with no chat yet: it is made now, and the list picks it.
    if (!id && person) {
      id = (await openContactChat(person.id, channel.id))?.id;
      if (id) (props.onOpened ?? ((made: string) => go.channel(channel.id, made)))(id);
    }
    let ok = Boolean(id);
    if (id && mode === "me") ok = await sendDirect(id, words);
    else if (id) await send(id, words);
    setBusy(false);
    if (ok) setText("");
    if (id && mode === "me") void loadThread(id);
  };
  const empty = !thread || (load === "ready" && !count);
  const first = empty && mode === "agent";
  const writeLabel =
    mode === "me"
      ? t("ch.writeMe", { name })
      : t(first ? "ch.writeAgentFirst" : "ch.writeAgent", { agent: agentName, name });
  const hint =
    mode === "me"
      ? t("ch.hint.me", { name })
      : t(first ? "ch.hint.agentFirst" : "ch.hint.agent", { agent: agentName, name });
  const meta = [
    props.presence?.online
      ? t("ch.online")
      : props.presence?.last_seen
        ? t("ch.lastSeen", { when: shortWhen(props.presence.last_seen) })
        : undefined,
    person?.nickname,
    person?.relation ? t(RELATION_KEY[person.relation]) : undefined,
  ].filter(Boolean);
  const address = addressText(channel.type, person, channel.id);
  const flags = useContactFlags(person, channel.id);
  // Only WhatsApp can send old messages again (the owner's phone keeps them).
  const lostFiles =
    channel.type === "whatsapp" &&
    (messages ?? []).some(
      (m) =>
        m.author.kind === "person" &&
        !m.parts.some((p) => p.type === "file" || p.type === "image") &&
        m.parts.some((p) => p.type === "text" && LOST_FILE.test(p.text)),
    );
  const recover = async () => {
    setRecovering(true);
    await recoverFiles(threadId);
    setRecovering(false);
  };

  return (
    <section ref={box} className="chan__chat" aria-label={name}>
      <header className="chan__chathead">
        <IconButton
          size="sm"
          className="chan__back"
          label={t("ch.back")}
          icon={<Icons.ArrowLeft size={14} />}
          onClick={props.onBack}
        />
        <button
          type="button"
          className="chan__who"
          aria-label={t("ch.openContact", { name })}
          aria-expanded={props.card}
          onClick={props.onToggleCard}
        >
          <ContactFace person={person} name={name} presence={props.presence} />
          <span className="chan__titles">
            <span className="chan__name">{name}</span>
            {/* The app is said once, in words under the name, as in an agent's chat. */}
            <span className="chan__metaline">
              <Tag>
                <KindIcon kind={channel.type} size={11} /> {channelLabel}
              </Tag>
              {meta.length > 0 && <span className="chan__meta">{meta.join(" · ")}</span>}
              <ContactFlags flags={flags} />
            </span>
          </span>
        </button>
        {lostFiles && (
          <Button
            size="sm"
            variant="ghost"
            title={t("ch.recover.hint")}
            leadingIcon={<Icons.Download size={14} />}
            disabled={recovering}
            onClick={() => void recover()}
          >
            {t("ch.recover")}
          </Button>
        )}
      </header>
      <StickyScroll
        resetKey={threadId || (person?.id ?? "")}
        toBottomLabel={t("chat.toBottom")}
        className="chan__msgs"
        contentClassName="chan__msglist"
      >
        {empty ? (
          <div className="chan__pick">
            <EmptyState variant="dashed" icon={<Icons.MessageCircle />} title={t("ch.empty.title", { name })}>
              {[address, t("ch.empty.body", { agent: agentName, name })].filter(Boolean).join(" · ")}
            </EmptyState>
          </div>
        ) : load !== "ready" && !messages ? (
          <Skeleton height={120} />
        ) : (
          <>
            {(messages ?? []).map((m) => (
              <Fragment key={m.id}>
                <Bubble
                  m={m}
                  agentName={m.author.kind === "agent" ? (agents[m.author.id]?.name ?? agentName) : agentName}
                  mail={channel.type === "email"}
                />
                {suggested.of(m).map((s) => (
                  <SuggestedReply
                    key={s.id}
                    suggestion={s}
                    channel={channel}
                    agentName={agentName}
                    onDone={() => {
                      suggested.reload();
                      void loadThread(threadId);
                    }}
                  />
                ))}
              </Fragment>
            ))}
            {thread && (
              <FailedAnswer
                thread={thread}
                agentId={agentId}
                name={name}
                onWrite={() => {
                  setMode("me");
                  box.current?.querySelector<HTMLElement>(".chan__composer textarea")?.focus();
                }}
              />
            )}
          </>
        )}
      </StickyScroll>
      {/* The same composer as a room's: the line, and under it who writes, what each choice does on hover. */}
      <div className="chat__composer chan__composer">
        <Composer
          className="composer--slim"
          // The box's layout: the slim line is drawn over it.
          toolbar={<></>}
          placeholder={writeLabel}
          inputLabel={writeLabel}
          labels={{ send: t("composer.send"), stop: t("composer.stop") }}
          sendHint={t("composer.sendHint")}
          value={text}
          onValueChange={setText}
          disabled={busy}
          onSubmit={() => void submit()}
        />
        <div className="chat__composer-foot">
          <Tooltip content={hint}>
            <span className="chat__roommode">
              <SegmentedControl
                size="sm"
                label={t("ch.who")}
                value={mode}
                onValueChange={setMode}
                options={[
                  { value: "agent", label: t("ch.agentAnswers", { agent: agentName }) },
                  { value: "me", label: t("ch.iWrite") },
                ]}
              />
            </span>
          </Tooltip>
        </div>
      </div>
    </section>
  );
}

/** Where a public comment was made, and the way there when its address is known. */
function CommentedOn({ kind, link }: { kind: string; link: string | undefined }) {
  const t = useT();
  const label = t(kind === "Reel" ? "ch.comment.reel" : "ch.comment.post");
  if (!link) return <>{label} · </>;
  return (
    <>
      <a href={link} target="_blank" rel="noreferrer">
        {label}
      </a>
      {" · "}
    </>
  );
}

const MARK_LABEL: Record<string, MessageKey> = {
  "mail.automatic": "ch.mark.automatic",
  "mail.spam": "ch.mark.spam",
  "mail.unverified": "ch.mark.unverified",
  "mail.blocked": "ch.mark.blocked",
  "mail.outside": "ch.mark.outside",
};

function Bubble({ m, agentName, mail }: { m: Message; agentName: string; mail: boolean }) {
  const t = useT();
  const said = m.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
  const comment = m.author.kind === "person" ? receivedComment(said) : undefined;
  const words = m.author.kind === "agent" && isSignal(said) ? "" : withoutFilesNote(m.parts, comment?.body ?? said);
  const media = mediaBlocks(m.parts).filter((b) => b.kind !== "part");
  // A received mail's formatted copy is the mail itself, not a file of it.
  const formatted = mail
    ? m.parts.find((p) => p.type === "file" && p.mime === "text/html" && p.name === "mail.html")
    : undefined;
  const files = bubbleFiles(m.parts).filter((p) => p !== formatted);
  // A kept mail nobody answers (spam, automatic…) says why at its foot.
  const marks = m.parts.flatMap((p) => (p.type === "notice" && p.code.startsWith("mail.") ? [p.code] : []));
  // What its agent asked the owner here: only they see it, and here they answer it.
  const asked = m.parts.filter((p) => p.type === "input");
  const consultations = m.parts.filter((p) => p.type === "subthread");
  const agents = useShownAgents();
  // What it left for the owner is shown as its tasks, a click away; the looks it took before say nothing more.
  const left = stepTasks(m.parts);
  const actions = m.parts.flatMap((p) =>
    p.type === "tool" &&
    p.status !== "error" &&
    !p.task &&
    !(p.tool === "pass_request" && left.length) &&
    !(p.tool === "consult_super_agent" && consultations.length)
      ? [p.title]
      : [],
  );
  const out = m.author.kind === "agent" || m.author.kind === "user";
  // The owner's words to the agent (what to answer) read apart from what was sent to the contact.
  const instruction = m.author.kind === "user" && !m.author.direct;
  const who =
    m.author.kind === "agent"
      ? agentName
      : instruction
        ? t("ch.youToAgent", { agent: agentName })
        : m.author.kind === "user"
          ? t("ch.you")
          : undefined;
  return (
    <>
      {actions.map((a) => (
        <p key={a} className="chan__note">
          <Icons.Bot size={12} /> {t("ch.agentDid", { agent: agentName, what: a })}
        </p>
      ))}
      {left.length > 0 && (
        <div className="chan__left">
          <p className="chan__note">
            <Icons.ListChecks size={12} /> {t("ch.agentLeft", { agent: agentName })}
          </p>
          <Suspense fallback={<Skeleton height={32} />}>
            <StepTasks ids={left} />
          </Suspense>
        </div>
      )}
      {consultations.map((part) => (
        <div key={part.thread_id} className="chan__consult">
          <Suspense fallback={<Skeleton height={32} />}>
            <SubthreadPart compact part={part} from={m.author.kind === "agent" ? agents[m.author.id] : undefined} />
          </Suspense>
        </div>
      ))}
      {asked.map((part) => (
        <div key={part.input_id} className="chan__consult">
          <Suspense fallback={<Skeleton height={96} />}>
            <InputPart part={part} />
          </Suspense>
        </div>
      ))}
      {(words || media.length > 0 || files.length > 0) && (
        <div className={`chan__bubble${out ? " is-out" : ""}${instruction ? " is-instruction" : ""}`}>
          {media.length > 0 && (
            <Suspense fallback={<Skeleton height={160} />}>
              {media.map((b) => (
                <MediaGroup key={b.key} block={b} />
              ))}
            </Suspense>
          )}
          {files.map((p) =>
            p.type === "file" ? <FilePart key={p.media_id} part={p} /> : <AudioPart key={p.media_id} part={p} />,
          )}
          {words && formatted?.type === "file" && m.author.kind === "person" ? (
            <Suspense fallback={<p className="chan__text">{words}</p>}>
              <ReceivedMail
                from={m.author.name}
                subject={receivedMail(words).subject}
                at={m.created_at}
                htmlId={formatted.media_id}
              />
            </Suspense>
          ) : words && mail && m.author.kind === "person" ? (
            <Suspense fallback={<p className="chan__text">{words}</p>}>
              <EmailCard
                mail={{ to: [], cc: [], from: m.author.name, date: "", ...receivedMail(words) }}
                messageId={m.id}
              />
            </Suspense>
          ) : (
            words && <p className="chan__text">{words}</p>
          )}
          {marks.map((code) => (
            <Tooltip key={code} content={t("ch.markHint")}>
              <span className="chan__mark">
                <Icons.Tag size={12} /> {t(MARK_LABEL[code] ?? "ch.mark.automatic")}
              </span>
            </Tooltip>
          ))}
          {m.reactions?.length ? (
            <span className="chan__reactions">
              <ReactionList list={m.reactions} agentName={agentName} />
            </span>
          ) : null}
          <span className="chan__when">
            {comment && <CommentedOn kind={comment.kind} link={comment.link} />}
            {[who, shortWhen(m.created_at)].filter(Boolean).join(" · ")}
            {out && !instruction && m.delivery && <DeliveryTicks state={m.delivery} />}
          </span>
        </div>
      )}
    </>
  );
}
