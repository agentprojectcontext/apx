import type { Agent, Message as Msg, Thread } from "@apx/protocol";
import { receivedMail } from "@apx/protocol/email-block";
import { displayHatNotice } from "@apx/protocol/hat-place";
import { isInMessageQueue } from "@apx/protocol/message-queue";
import { supersededRestarts } from "@apx/protocol/restart-notice";
import {
  ActivityPill,
  AgentAvatar,
  DayDivider,
  EmptyState,
  EngineIcon,
  Icons,
  MentionText,
  Message,
  Skeleton,
  StickyScroll,
  type StickyScrollHandle,
  SystemNote,
  Tooltip,
} from "@apx/ui";
import { memo, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef } from "react";
import { ReactionList, ViaFilter, ViaMark } from "../channels/MessageMarks.tsx";
import { dayLabel, sameDay } from "../common/format.ts";
import { useEngineLabel } from "../common/useEngineLabel.ts";
import { showTranscript } from "../data/actions.ts";
import { useChannels } from "../data/channels.ts";
import { projectDispatches } from "../data/dispatches.ts";
import { blobOf, isWorking, routineName, threadAgent } from "../data/identity.ts";
import { questionTarget } from "../data/questionNotice.ts";
import { useRunFace } from "../data/routines.ts";
import { useData, useShownAgents } from "../data/state.ts";
import { isKey, type MessageKey, useLanguage, useT } from "../i18n/index.ts";
import {
  AgentEvent,
  AgentTurn,
  EmailCard,
  FromTask,
  GroupPart,
  MediaGroup,
  MessageRail,
  NoticePart,
  OlderMessages,
  QuestionBanner,
  TaskBlank,
  TaskDescription,
  WornHat,
} from "../lazy.ts";
import { nav, useNav } from "../shell/nav.ts";

type AnswerCard = ReturnType<typeof answerCards> extends Map<string, infer C> ? C : never;
type GenerationImages = ReturnType<typeof imageGenerationRuns> extends Map<string, infer G> ? G : never;

import { answerCards, isAgentEvent } from "./agentEvent.ts";
import { MessageActions } from "./MessageActions.tsx";
import { FilePart } from "./parts/FilePart.tsx";
import { imageGenerationRuns } from "./parts/imageGeneration.ts";
import { AudioPart } from "./parts/lazyAudio.tsx";
import { bubbleFiles, mediaBlocks, withoutFilesNote } from "./parts/mediaGroups.ts";
import { latestPlan } from "./planLast.ts";
import { quotedIndex, quoteParts, splitQuote } from "./quote.ts";
import { askers, Regenerate, UserMessage } from "./Rewind.tsx";
import { isRoom, ownerOnChannel } from "./room.ts";
import { PersonFace, Speaker } from "./Speaker.tsx";
import { Thinking } from "./Thinking.tsx";

const EMPTY: Msg[] = [];

/**
 * `comments`: a task's conversation, read as comments (no skill chips on the agents' answers). `via`: only what came
 * on or went out on that channel (a channel's part of Home).
 */
export function Transcript({ thread, comments = false, via }: { thread: Thread; comments?: boolean; via?: string }) {
  const t = useT();
  const lang = useLanguage();
  const all = useData((s) => s.messages[thread.id] ?? EMPTY);
  const shown = useMemo(() => (via ? all.filter((m) => m.via === via) : all), [all, via]);
  // What waits for the agent's next turn sits above the composer (QueueTray), not where it was written.
  const dispatching = useData((s) => s.dispatching);
  const messages = useMemo(
    () => projectDispatches(shown, dispatching).filter((m) => !isInMessageQueue(m)),
    [shown, dispatching],
  );
  const generationRuns = useMemo(() => imageGenerationRuns(messages), [messages]);
  const agents = useShownAgents();
  const engineLabel = useEngineLabel(thread.engine);
  const engine = useMemo(
    () => (thread.engine && engineLabel ? { id: thread.engine, label: engineLabel } : undefined),
    [thread.engine, engineLabel],
  );
  const showTools = useNav((s) => s.tools);
  const agent = useRunFace(thread, threadAgent(thread, agents), agents);
  const look = thread.hat ? agents[thread.hat]?.look : undefined;
  // Who is at work in it: an engine session's engine, never the agent that opened it.
  const speaker = engine?.label ?? agent?.name ?? t("chat.theAgent");
  const mailIds = useChannels((s) =>
    s.channels
      .filter((c) => c.type === "email")
      .map((c) => c.id)
      .join(" "),
  );
  const mailChannels = useMemo(() => new Set(mailIds.split(" ")), [mailIds]);
  const scroll = useRef<StickyScrollHandle>(null);
  const scroller = useCallback(() => scroll.current?.content()?.parentElement, []);
  // Earlier messages wait in the core: the first one here is not the chat's first.
  const older = useData((s) => s.older[thread.id]);
  // Mounted from the first earlier page on, so it can put the view back when the last one goes in front.
  const paged = useRef<string>(undefined);
  if (older) paged.current = thread.id;
  const room = useMemo(() => isRoom(thread, messages), [thread, messages]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: day labels are re-made when the language changes
  const rows = useMemo(() => {
    const out: { key: string; day?: string; msg: Msg }[] = [];
    let prev: string | undefined;
    for (const m of messages) {
      out.push({ key: m.id, day: !prev || !sameDay(prev, m.created_at) ? dayLabel(m.created_at) : undefined, msg: m });
      prev = m.created_at;
    }
    return out;
  }, [messages, lang]);

  // A search result points at one message ("msg:<id>"): scroll to it once it is loaded, and light it for a moment.
  const focus = useNav((s) => s.focus);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tried again as the thread's messages arrive
  useEffect(() => {
    if (!focus?.startsWith("msg:")) return;
    const message = scroll.current?.content()?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(focus.slice(4))}"]`);
    if (!message) return;
    const row = questionTarget(message) ?? message;
    scroll.current?.release();
    nav.set({ focus: undefined });
    row.scrollIntoView({
      block: row.offsetHeight > (scroll.current?.content()?.parentElement?.clientHeight ?? 0) ? "start" : "center",
    });
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.classList.add("is-flash");
    row.addEventListener("animationend", () => row.classList.remove("is-flash"), { once: true });
  }, [focus, rows]);

  // Rows read the chat's messages only when asked (a quote's source, a rewind), so a streamed piece re-renders one row.
  const latest = useRef(messages);
  latest.current = messages;
  const currentMessages = useCallback(() => latest.current, []);
  // A reply's quote leads back to the message it was taken from.
  const sourceOf = useCallback((id: string, quote: string) => {
    const list = latest.current;
    const i = quotedIndex(
      list.map(textOf),
      list.findIndex((m) => m.id === id),
      quote,
    );
    return i >= 0 ? list[i]?.id : undefined;
  }, []);
  const askedBy = useMemo(() => askers(messages), [messages]);
  useEffect(() => showTranscript(thread.id), [thread.id]);

  const planAt = useMemo(() => latestPlan(messages), [messages]);
  const answered = useMemo(() => answerCards(messages), [messages]);
  const restarted = useMemo(() => supersededRestarts(messages), [messages]);
  const working = isWorking(thread.state);
  const ofTask = Boolean(thread.about_task || thread.task_id);
  return (
    <ViaFilter.Provider value={via}>
      {!comments && !via && thread.kind !== "routine" && (
        <Suspense fallback={null}>
          <QuestionBanner key={thread.id} thread={thread.id} scroll={scroll} />
        </Suspense>
      )}
      {!comments && thread.kind !== "routine" && messages.length > 1 && (
        <Suspense fallback={null}>
          <MessageRail key={thread.id} messages={messages} scroll={scroll} />
        </Suspense>
      )}
      <StickyScroll
        ref={scroll}
        resetKey={thread.id}
        toBottomLabel={t("chat.toBottom")}
        className="chat__scroll"
        contentClassName={room ? "transcript transcript--room" : "transcript"}
      >
        {rows.length === 0 && !working && thread.kind === "group" && (
          <Suspense fallback={null}>
            <GroupPart part="empty" thread={thread} />
          </Suspense>
        )}
        {rows.length === 0 && !working && !(thread.from_task || ofTask) && thread.kind !== "group" && (
          <EmptyState
            icon={<Icons.MessageCircle />}
            title={t("chat.with", { name: engineLabel ?? agent?.name ?? thread.title })}
          >
            {t("chat.startHint")}
          </EmptyState>
        )}
        {rows.length === 0 && !working && ofTask && (
          <Suspense fallback={null}>
            <TaskBlank thread={thread} />
          </Suspense>
        )}
        {thread.from_task && !older && (
          <Suspense fallback={null}>
            <FromTask thread={thread} />
          </Suspense>
        )}
        {paged.current === thread.id && (
          <Suspense fallback={null}>
            <OlderMessages thread={thread.id} state={older} rows={rows} scroller={scroller} />
          </Suspense>
        )}
        {rows.map(({ key, day, msg }, i) => (
          <TranscriptRow
            key={key}
            thread={thread}
            msg={displayHatNotice(msg, agent)}
            day={day}
            first={i === 0 && !older}
            comments={comments}
            room={room}
            showTools={showTools}
            mailChannel={msg.author.kind === "person" && mailChannels.has(msg.author.channel)}
            agent={agent}
            author={
              msg.author.kind === "agent" ? (msg.author.id === agent?.id ? agent : agents[msg.author.id]) : undefined
            }
            engine={engine}
            card={answered.get(msg.id)}
            showPlan={msg.id === planAt}
            hideRestart={restarted.has(msg.id)}
            generationImages={msg.run_id ? generationRuns.get(msg.run_id) : undefined}
            asker={askedBy.get(msg.id)}
            messages={currentMessages}
            sourceOf={sourceOf}
          />
        ))}
        {working && thread.kind === "group" && (
          <Suspense fallback={null}>
            <GroupPart part="activity" thread={thread} />
          </Suspense>
        )}
        {working && thread.kind !== "group" && (
          <Thinking
            threadId={thread.id}
            name={speaker}
            face={
              engine ? (
                <EngineIcon engine={engine.id} tile size={26} />
              ) : (
                agent && (
                  <AgentAvatar
                    name={agent.name}
                    blob={blobOf(agent)}
                    size={26}
                    hat={
                      look && (
                        <Suspense fallback={null}>
                          <WornHat look={look} blob={blobOf(agent)} />
                        </Suspense>
                      )
                    }
                  />
                )
              )
            }
          />
        )}
        {thread.state === "queued" && (
          <div className="transcript__activity">
            <ActivityPill label={t("chat.agentQueued", { name: speaker })} />
          </div>
        )}
        {thread.state === "input-required" && (
          <div className="transcript__activity">
            <ActivityPill tone="danger" label={t("chat.agentWaiting", { name: speaker })} />
          </div>
        )}
      </StickyScroll>
    </ViaFilter.Provider>
  );
}

type RowProps = {
  thread: Thread;
  msg: Msg;
  day: string | undefined;
  first: boolean;
  comments: boolean;
  room: boolean;
  showTools: boolean;
  /** A person's mail that reached an email channel. */
  mailChannel: boolean;
  /** The chat's agent. */
  agent: Agent | undefined;
  /** The agent who wrote this message. */
  author: Agent | undefined;
  engine: { id: string; label: string } | undefined;
  card: AnswerCard | undefined;
  showPlan: boolean;
  hideRestart: boolean;
  generationImages: GenerationImages | undefined;
  asker: Msg | undefined;
  messages: () => Msg[];
  sourceOf: (id: string, quote: string) => string | undefined;
};

/** One message of the transcript; it renders again only when its own props change (not with every streamed piece). */
const TranscriptRow = memo(function TranscriptRow({
  thread,
  msg,
  day,
  first,
  comments,
  room,
  showTools,
  mailChannel,
  agent,
  author,
  engine,
  card,
  showPlan,
  hideRestart,
  generationImages,
  asker,
  messages,
  sourceOf,
}: RowProps) {
  const t = useT();
  const runState = useData((s) => (msg.run_id ? s.runs[msg.run_id]?.state : undefined));
  if (msg.author.kind === "agent" && msg.parts.length === 0 && runState === "completed") return null;
  const reactionsOf = (m: Msg) =>
    m.reactions?.length ? <ReactionList list={m.reactions} agentName={agent?.name ?? ""} /> : undefined;
  return (
    <div className="transcript__row" data-msg={msg.id}>
      {day && <DayDivider label={day} />}
      {thread.task_id && first && textOf(msg) === "Work on this task." && (
        <Suspense fallback={null}>
          <TaskDescription id={thread.task_id} />
        </Suspense>
      )}
      {thread.kind === "routine" && msg.author.kind === "user" && first ? (
        <RoutinePrompt name={routineName(thread)} text={textOf(msg)} />
      ) : msg.author.kind === "user" ? (
        <>
          <UserMedia message={msg} from="user" />
          <UserMessage
            thread={thread}
            message={msg}
            messages={messages}
            text={textOf(msg)}
            reactions={reactionsOf(msg)}
          >
            <UserFiles message={msg} />
            <UserText text={textOf(msg)} sourceOf={(quote) => sourceOf(msg.id, quote)} />
          </UserMessage>
        </>
      ) : ownerOnChannel(msg) ? (
        <>
          <UserMedia message={msg} from="user" />
          {(textOf(msg) || bubbleFiles(msg.parts).length > 0) && (
            <Message
              from="user"
              variant="bubble"
              meta={<ViaMark thread={thread} message={msg} />}
              reactions={reactionsOf(msg)}
              actions={<MessageActions thread={thread} message={msg} text={textOf(msg)} speak={false} />}
            >
              <UserFiles message={msg} />
              <UserText text={textOf(msg)} sourceOf={(quote) => sourceOf(msg.id, quote)} />
            </Message>
          )}
        </>
      ) : msg.author.kind === "system" ? (
        <SystemMessage message={msg} />
      ) : msg.author.kind === "person" ? (
        <>
          <Speaker face={<PersonFace id={msg.author.id} name={msg.author.name} />} name={msg.author.name} />
          {/* A sticker or a photo alone: what anyone put on it shows on the picture, there is no bubble. */}
          <UserMedia
            message={msg}
            from="agent"
            reactions={textOf(msg) || bubbleFiles(msg.parts).length > 0 ? undefined : reactionsOf(msg)}
          />
          {(textOf(msg) || bubbleFiles(msg.parts).length > 0) && (
            <Message
              from="agent"
              variant={mailChannel && textOf(msg) ? "bare" : "bubble"}
              meta={<ViaMark thread={thread} message={msg} />}
              reactions={reactionsOf(msg)}
              actions={<MessageActions thread={thread} message={msg} text={textOf(msg)} />}
            >
              <UserFiles message={msg} />
              {mailChannel && textOf(msg) ? (
                <ReceivedMail message={msg} from={msg.author.name}>
                  <UserText text={textOf(msg)} sourceOf={(quote) => sourceOf(msg.id, quote)} />
                </ReceivedMail>
              ) : (
                <UserText text={textOf(msg)} sourceOf={(quote) => sourceOf(msg.id, quote)} />
              )}
            </Message>
          )}
        </>
      ) : msg.author.kind === "surface" ? (
        <SystemNote icon={<Icons.LayoutGrid size={12} />} className="transcript__fromsurface">
          {t("chat.fromWidget")} <b>{msg.author.title}</b>: {textOf(msg)}
        </SystemNote>
      ) : isAgentEvent(thread, msg) ? (
        <Suspense fallback={<SystemNote>{textOf(msg)}</SystemNote>}>
          <AgentEvent message={msg} agent={author} asker={agent} card={card}>
            <AgentTurn
              thread={thread}
              message={msg}
              generationImages={generationImages}
              agent={author}
              showAvatar={false}
              showTools={showTools}
              showSkills={false}
              showPlan={showPlan}
              hideRestart={hideRestart}
            />
          </AgentEvent>
        </Suspense>
      ) : (
        <Suspense fallback={<Skeleton width="55%" height={44} shape="block" />}>
          <AgentTurn
            thread={thread}
            message={msg}
            generationImages={generationImages}
            agent={author}
            showAvatar={room}
            showTools={showTools}
            showSkills={!comments}
            showPlan={showPlan}
            hideRestart={hideRestart}
            // Only the engine's answers are its own: the task its caller sent is the caller's words.
            // Its answers: from a run here, or read from its own program. Its caller's task names no model.
            engine={msg.run_id || msg.model ? engine : undefined}
            actions={<Regenerate thread={thread} message={msg} from={asker} messages={messages} />}
          />
        </Suspense>
      )}
    </div>
  );
});

/** What APX itself says in a thread: notices (paused, summarized) and plain notes. */
function SystemMessage({ message }: { message: Msg }) {
  const t = useT();
  const notices = message.parts.filter((p) => p.type === "notice");
  if (!notices.length) return <SystemNote>{textOf(message)}</SystemNote>;
  return (
    <>
      {notices.map((p, i) => (
        // Its words in the owner's language while the notice's own look loads.
        // biome-ignore lint/suspicious/noArrayIndexKey: a message's parts never reorder.
        <Suspense key={i} fallback={isKey(`notice.${p.code}`) ? t(`notice.${p.code}` as MessageKey, p.vars) : p.text}>
          <NoticePart part={p} />
        </Suspense>
      ))}
    </>
  );
}

/** A routine run opens with the routine's instructions: folded, so what the agent told stands out. */
function RoutinePrompt({ name, text }: { name: string; text: string }) {
  const t = useT();
  return (
    <details className="transcript__routine">
      <summary>
        <Icons.Clock size={13} />
        <span>{t("thread.routinePrompt", { name })}</span>
        <Icons.ChevronRight size={13} className="transcript__routinechev" />
      </summary>
      <p className="transcript__routinetext">{text}</p>
    </details>
  );
}

/** A message's pictures and videos, as blocks of their own beside its bubble: a grid, a carousel. */
function UserMedia({ message, from, reactions }: { message: Msg; from: "user" | "agent"; reactions?: ReactNode }) {
  const groups = mediaBlocks(message.parts).filter((b) => b.kind !== "part");
  if (!groups.length) return null;
  return (
    <Message from={from} variant="bare" className="transcript__media" reactions={reactions}>
      <Suspense fallback={null}>
        {groups.map((g) => (
          <MediaGroup key={g.key} block={g} />
        ))}
      </Suspense>
    </Message>
  );
}

/** What else the owner attached to a message (voice notes, other files), inside its bubble. */
function UserFiles({ message }: { message: Msg }) {
  const files = bubbleFiles(message.parts);
  if (!files.length) return null;
  return (
    <div className="transcript__files">
      {files.map((p) =>
        p.type === "file" ? (
          <FilePart key={p.media_id} part={p} />
        ) : p.type === "audio" ? (
          <AudioPart key={p.media_id} part={p} />
        ) : null,
      )}
    </div>
  );
}

function textOf(m: Msg): string {
  const text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n");
  const said = m.parts.some((p) => p.type === "audio") ? text.replace(/\[voice note\]\s*/g, "") : text;
  return withoutFilesNote(m.parts, said);
}

/**
 * The owner's (or a contact's) words as written; a leading "> " quote shows as the quote they answer, and leads back
 * to the message it was taken from when that one is still in the chat.
 */
/** A mail that reached an email channel, as an email card (its plain words while the card loads). */
function ReceivedMail({ message, from, children }: { message: Msg; from: string; children: ReactNode }) {
  const { subject, body } = receivedMail(textOf(message));
  return (
    <Suspense fallback={children}>
      <EmailCard mail={{ to: [], cc: [], from, subject, date: "", body }} messageId={message.id} />
    </Suspense>
  );
}

function UserText({ text, sourceOf }: { text: string; sourceOf: (quote: string) => string | undefined }) {
  const t = useT();
  const { quote, rest } = splitQuote(text);
  const source = quote ? sourceOf(quote) : undefined;
  const { author, text: words } = quoteParts(quote);
  const body = (
    <>
      {author && <span className="transcript__quoteauthor">{author}</span>}
      <span className="transcript__quotetext">{words}</span>
    </>
  );
  return (
    <>
      {quote &&
        (source ? (
          <Tooltip content={t("msg.quoteJump")}>
            <button
              type="button"
              className="transcript__quote is-link"
              onClick={() => nav.set({ focus: `msg:${source}` })}
            >
              {body}
            </button>
          </Tooltip>
        ) : (
          <blockquote className="transcript__quote">{body}</blockquote>
        ))}
      {rest && (
        <p className="transcript__usertext">
          <MentionText text={rest} />
        </p>
      )}
    </>
  );
}
