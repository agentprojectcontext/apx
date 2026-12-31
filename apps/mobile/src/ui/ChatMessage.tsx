import { type ReactNode, useContext, useMemo, useState } from "react";
import { type GestureResponderEvent, Pressable, Text, View } from "react-native";
import { DocumentNavigation } from "../chat/documents";
import { linkedTasks, parseMarkdown, plainText } from "../chat/markdown";
import { type MediaItem, mediaRows } from "../chat/media";
import { isSkipAnswer } from "../chat/signals";
import { viaOf } from "../chat/via";
import { clock } from "../format";
import { engineName } from "../hooks/chatSelectors";
import type { Agent, Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import {
  type ApxClient,
  canReact,
  displayHatNotice,
  isRestartNotice,
  type Message,
  receivedComment,
  receivedMail,
} from "../protocol";
import { PassedWords, TaskChips } from "../tasks/TaskChips";
import { stepTasks, wordsPassed } from "../tasks/taskLists";
import { ActionGroup } from "./ActionGroup";
import { AgentEventCard } from "./chat/AgentEventCard";
import { BrowserCard } from "./chat/BrowserCard";
import { formsImage, isAgentEvent } from "./chat/blocks";
import { ChangesCard } from "./chat/ChangesCard";
import { ChannelPlanCard } from "./chat/ChannelPlanCard";
import { ChoicesCard, type ChoicesFor } from "./chat/ChoicesCard";
import { ConnectCard } from "./chat/ConnectCard";
import { chipDetails, chipFold } from "./chat/chips";
import { EmailCard, MailContext } from "./chat/EmailCard";
import { HatListCard } from "./chat/HatListCard";
import { type HatChat, HatPlanCard } from "./chat/HatPlanCard";
import { ImageGenerating } from "./chat/ImageGenerating";
import { InputCard, type Respond } from "./chat/InputCard";
import { DeliveryTicks, Reactions, ViaMark } from "./chat/MessageMarks";
import { type ContinueSession, type GoOn, NoticeCard, type SessionState } from "./chat/NoticeCard";
import { PlanCard } from "./chat/PlanCard";
import { ReactionGuide } from "./chat/ReactionGuide";
import { SkillsRow } from "./chat/SkillsRow";
import { SubthreadCard } from "./chat/SubthreadCard";
import { SurfaceCard } from "./chat/SurfaceCard";
import { TakenMark, useTaken, type WaitingActions, WaitingControls } from "./chat/WaitingControls";
import { WorkOfferCard } from "./chat/WorkOfferCard";
import { EngineIcon } from "./EngineIcon";
import { Icon } from "./Icon";
import { AgentAvatar } from "./kit";
import { Markdown } from "./Markdown";
import { MessageSheet } from "./MessageSheet";
import { ImageGrid } from "./media/ImageGrid";
import { MediaRow } from "./media/MediaRow";
import { MediaSheet } from "./media/MediaSheet";
import { MediaViewer } from "./media/MediaViewer";
import { VideoCarousel } from "./media/VideoCarousel";
import { PersonAvatar } from "./PersonAvatar";
import type { ShowReactions } from "./QuickReactions";
import { ReactionPicker } from "./ReactionPicker";
import { makeStyles, useTheme } from "./theme";

export type { ContinueSession, GoOn, Respond };

type Open =
  | { kind: "text" }
  | { kind: "media"; item: MediaItem }
  | { kind: "viewer"; items: MediaItem[]; start: number };
/** The chat a message is in, as far as its blocks need it. */
export type ChatOf = {
  kind: string;
  agent_ids: string[];
  project_id?: string | undefined;
  channel?: { id: string } | undefined;
  /** An outside engine's own session: the engine speaks in it, not the agent that opened it. */
  engine?: string | undefined;
};

export function ChatMessage({
  message: original,
  agents,
  waiting: chatWaiting = false,
  runState: chatRunState,
  runStates,
  thread,
  projects,
  former,
  last = false,
  client,
  send,
  respond,
  goOn,
  continueSession,
  sessionState,
  openThread,
  tasks,
  openTask,
  movedTo,
  mailChannels,
  channels = [],
  queue,
  showPlan = true,
  restartSuperseded = false,
  quickReact,
  hatChat,
}: {
  message: Message;
  quickReact?: ShowReactions;
  /** Where a hat written here can be put on. */
  hatChat?: HatChat | undefined;
  agents: Agent[];
  waiting?: boolean;
  /** The chat's run state: a picture being made shows forming while it works. */
  runState?: string;
  runStates?: Readonly<Record<string, string>>;
  thread?: ChatOf;
  projects?: ReadonlyArray<{ id: string; name: string; hats?: string }>;
  former?: Agent[];
  /** The chat's newest message: offers (choices) wait only there. */
  last?: boolean;
  client?: ApxClient;
  /** Says something in this chat as the owner. */
  send?: (text: string) => Promise<unknown>;
  respond: Respond;
  goOn?: GoOn;
  continueSession?: ContinueSession;
  sessionState?: SessionState;
  /** Opens another chat: the one a sub-thread card stands for. */
  openThread?: (id: string) => void;
  /** The office's tasks, for the chips of those an answer worked with, and what a tap on one does. */
  tasks?: readonly Task[];
  openTask?: (id: string) => void;
  /** Where a delegated session goes on once the owner made it theirs (DECISIONS.md#d-322). */
  movedTo?: (id: string) => string | undefined;
  /** The email channels' ids: what a contact wrote on one shows as a mail. */
  mailChannels?: ReadonlySet<string>;
  /** Whether its plan shows: only the chat's newest one does. */
  showPlan?: boolean;
  /** A later message says the restart again: its line replaces this one. */
  restartSuperseded?: boolean;
  /** The office's chat apps: a message that came in or went out on one says so. */
  channels?: ReadonlyArray<{ id: string; type: string; label: string }>;
  /** What the owner can do with their own message while it waits; `line` when it waits in line for the next turn. */
  queue?: { actions: WaitingActions; line?: Message[] };
}) {
  const message = displayHatNotice(
    original,
    agents.find((one) => one.id === thread?.agent_ids[0]),
  );
  // A newer turn must not make the history look active again.
  const runState = message.run_id && runStates ? runStates[message.run_id] : chatRunState;
  const waiting = message.run_id && runStates ? runState === "input-required" : chatWaiting;
  const openDocument = useContext(DocumentNavigation);
  const theme = useTheme();
  const s = useStyles();
  const mailContext = useMemo(() => ({ client, messageId: message.id }), [client, message.id]);
  const author = message.author;
  const mine = author.kind === "user";
  const directMessage = author.kind === "agent" && (author.from_home ?? author.from_session);
  const folded = chipFold(message.parts);
  const tools = message.parts.filter((part) => part.type === "tool").filter((part) => !folded.calls.has(part.call_id));
  const agent = author.kind === "agent" ? agents.find((one) => one.id === author.id) : undefined;
  const name =
    author.kind === "agent"
      ? // Only the engine's answers are its own: the task its caller sent is the caller's words.
        thread?.engine && (message.run_id || message.model)
        ? engineName(thread.engine)
        : (agent?.name ?? t("agent"))
      : "name" in author
        ? author.name
        : author.kind === "surface"
          ? author.title
          : "APX";
  const live = runState === "working" || runState === "submitted" || runState === "queued";
  const rows = useMemo(() => mediaRows(message.parts, { shown: showPlan, live }), [message.parts, showPlan, live]);
  const hasText = rows.some((row) => row.kind === "part" && row.part.type === "text" && row.part.text.trim());
  const generating = formsImage(message.parts, runState);
  const event = thread ? isAgentEvent(thread, message) : false;
  const activityOnly =
    author.kind === "agent" &&
    !event &&
    (tools.length > 0 || rows.length > 0) &&
    rows.every(
      (row) =>
        row.kind === "part" &&
        (row.part.type === "notice" ||
          row.part.type === "plan" ||
          row.part.type === "subthread" ||
          (row.part.type === "input" && row.part.state !== "pending")),
    );
  // What only says a restart cut the turn is the system's line: no name under it.
  const restartOnly =
    author.kind === "agent" &&
    !event &&
    tools.length === 0 &&
    rows.length > 0 &&
    rows.every((row) => row.kind === "part" && isRestartNotice(row.part));
  const skills = event ? undefined : message.parts.find((part) => part.type === "skills");
  const guide = message.reactions?.find((r) => r.by === "owner")?.guide;
  const reactionClient = client && thread && !event && canReact(thread, message) ? client : undefined;
  const [open, setOpen] = useState<Open>();
  // A copy is the message's words as they read: the owner's as typed, an agent's without the markdown marks.
  const words = () => {
    const text = message.parts.flatMap((part) => (part.type === "text" && part.text.trim() ? [part.text] : []));
    return mine ? text.join("\n\n") : text.map((one) => plainText(parseMarkdown(one))).join("\n\n");
  };
  const menu = (item: MediaItem) => setOpen({ kind: "media", item });
  // One question of getting to know the owner: kept by the core, which asks the next; the last goes to the agent.
  const pick = async (step: ChoicesFor, value: string, said: string) => {
    if (!client || !send || author.kind !== "agent") return;
    if (step === "personality") await client.call("agents.update", { agent: author.id, personality: value });
    const r = await client.call("setup.onboard", { step, answer: said });
    if (r.say) await send(r.say);
  };
  const chatAgent = agents.find((one) => one.id === thread?.agent_ids[0])?.name;
  const marks = message.reactions?.length ? <Reactions list={message.reactions} agentName={chatAgent ?? name} /> : null;
  const anchor =
    marks && author.kind !== "person" && !event
      ? rows
          .filter(
            (row) =>
              row.kind === "part" &&
              row.part.type === "text" &&
              row.part.text.trim() &&
              (mine || !isSkipAnswer(row.part.text)),
          )
          .at(-1)
      : undefined;
  const proposed = new Set(
    message.parts.flatMap((p) =>
      p.type === "task" && tasks?.some((task) => task.id === p.task_id && task.proposed) ? [p.task_id] : [],
    ),
  );
  const body: ReactNode[] = rows.map((row) => {
    const key = row.key;
    if (row.kind === "images")
      return (
        <ImageGrid
          key={key}
          items={row.items}
          onOpen={(start) => setOpen({ kind: "viewer", items: row.items, start })}
          onMenu={menu}
        />
      );
    if (row.kind === "videos") return <VideoCarousel key={key} items={row.items} onMenu={menu} />;
    if (row.kind === "media") return <MediaRow key={key} item={row.item} onMenu={menu} />;
    const part = row.part;
    switch (part.type) {
      case "text": {
        if (!part.text.trim()) return null;
        // SKIP is the agent saying there was nothing worth telling, not words for the owner.
        if (!mine && isSkipAnswer(part.text))
          return (
            <View key={key} accessibilityRole="text" style={s.quiet}>
              <Icon name="BellOff" size={11} color={theme.fgSubtle} />
              <Text style={s.quietText}>{t("quietAnswer")}</Text>
            </View>
          );
        if (author.kind === "person" && mailChannels?.has(author.channel)) {
          const { subject, body } = receivedMail(part.text);
          return <EmailCard key={key} mail={{ to: [], cc: [], from: author.name, subject, date: "", body }} />;
        }
        const react =
          reactionClient && quickReact
            ? (e: GestureResponderEvent) => quickReact(e, message, reactionClient)
            : undefined;
        const bubble = (
          <Pressable
            key={key}
            accessibilityHint={react ? t("quickReactionHint") : t("messageMenuHint")}
            onPress={react}
            onLongPress={() => setOpen({ kind: "text" })}
            delayLongPress={350}
            style={({ pressed }) => [
              s.bubble,
              mine ? s.mineBox : s.theirs,
              row === anchor && s.marked,
              pressed && { opacity: 0.85 },
            ]}
          >
            {mine ? (
              <Text style={s.mineText}>{part.text}</Text>
            ) : (
              <Markdown
                text={(author.kind === "person" && receivedComment(part.text)?.body) || part.text}
                selectable={false}
                onAsk={send}
                openTask={openTask}
              />
            )}
          </Pressable>
        );
        if (row !== anchor) return bubble;
        return (
          <View key={key} style={[!mine && s.theirs, s.anchor]}>
            {bubble}
            <Pressable
              testID="text-reaction"
              disabled={!react}
              onPress={react}
              hitSlop={6}
              accessibilityRole={react ? "button" : undefined}
              accessibilityLabel={react ? t("reactionOwner") : undefined}
              style={[s.badge, mine ? { right: 6 } : { left: 6 }]}
            >
              {marks}
            </Pressable>
          </View>
        );
      }
      case "input":
        return <InputCard client={client} key={key} part={part} respond={respond} />;
      case "notice":
        if (folded.later.has(part) || (restartSuperseded && isRestartNotice(part))) return null;
        return (
          <NoticeCard
            key={key}
            part={part}
            client={client}
            details={chipDetails(message.parts, part.code)}
            goOn={goOn}
            continueSession={continueSession}
            sessionState={sessionState}
          />
        );
      case "subthread":
        return (
          <SubthreadCard
            key={key}
            part={part}
            agents={agents}
            from={name}
            openThread={openThread}
            movedTo={movedTo?.(part.thread_id)}
          />
        );
      case "changes":
        return (
          <ChangesCard
            key={key}
            part={part}
            thread={message.thread_id}
            message={message.id}
            index={message.parts.indexOf(part)}
          />
        );
      case "browser":
        return (
          <BrowserCard
            key={key}
            client={client}
            part={part}
            agentName={agent?.name ?? t("theAgent")}
            current={live || waiting}
          />
        );
      case "choices":
        return last && client && send && author.kind === "agent" ? (
          <ChoicesCard key={key} part={part} pick={(value, said) => pick(part.for, value, said)} />
        ) : null;
      case "connect":
        return <ConnectCard key={key} part={part} client={client} />;
      case "plan":
        return <PlanCard key={key} label={t("plan")} steps={part.steps} collapsible />;
      case "file":
        // Only a document snapshot gets here; other files are media rows.
        return (
          <Pressable
            key={key}
            style={s.line}
            accessibilityRole="button"
            disabled={!openDocument || !!part.removed_at}
            accessibilityLabel={part.document?.title ?? part.name}
            onPress={() =>
              openDocument?.({
                kind: "snapshot",
                id: part.media_id,
                name: part.name,
                bytes: part.bytes,
                mime: part.mime,
                title: part.document?.title ?? part.name,
                format: part.document?.format ?? "text",
              })
            }
          >
            <Icon name="FileText" size={14} color={theme.fgMuted} />
            <Text numberOfLines={1} style={s.lineText}>
              {part.document?.title ?? part.name}
            </Text>
            {part.removed_at ? <Text style={s.lineText}>{t("mediaUnavailable")}</Text> : null}
            {openDocument && !part.removed_at ? <Icon name="ChevronRight" size={14} color={theme.fgMuted} /> : null}
          </Pressable>
        );
      case "surface":
        return <SurfaceCard key={key} part={part} client={client} />;
      case "channel_plan":
        return <ChannelPlanCard key={key} part={part} messageId={message.id} client={client} />;
      case "hat_plan":
        return <HatPlanCard key={key} part={part} messageId={message.id} client={client} chat={hatChat} />;
      case "hat_list":
        return <HatListCard key={key} part={part} />;
      case "task": {
        const task = tasks?.find((one) => one.id === part.task_id);
        if (
          !task?.proposed ||
          author.kind !== "agent" ||
          message.parts.some((p) => p.type === "work_offer" && p.task_id === task.id)
        )
          return null;
        return (
          <WorkOfferCard
            key={key}
            part={{
              type: "work_offer",
              kind: "task",
              state: "offered",
              offer_id: task.id,
              task_id: task.id,
              agent_id: task.assignee,
              project_id: task.project_id,
              task_updated_at: task.updated_at,
              title: task.title,
            }}
            threadId={message.thread_id}
            messageId={message.id}
            client={client}
            agents={agents}
            former={former}
            projects={projects}
            send={send}
            openThread={openThread}
          />
        );
      }
      case "work_offer":
        return (
          <WorkOfferCard
            key={key}
            part={part}
            threadId={message.thread_id}
            messageId={message.id}
            client={client}
            agents={agents}
            projects={projects}
            former={former}
            send={send}
            openThread={openThread}
          />
        );
      default:
        return null;
    }
  });
  // What its steps touched shows above the words; a task only named in them, under.
  const touched = stepTasks(message.parts).filter((id) => !proposed.has(id));
  const named = mine
    ? []
    : message.parts
        .flatMap((part) => (part.type === "text" ? linkedTasks(part.text) : []))
        .filter((id) => !touched.includes(id) && !proposed.has(id));
  const content = (
    <>
      {skills?.type === "skills" ? <SkillsRow part={skills} client={client} projectId={thread?.project_id} /> : null}
      {tools.length > 0 ? (
        <ActionGroup
          parts={tools}
          waiting={waiting}
          ended={runState === "completed" || runState === "failed" || runState === "canceled"}
        />
      ) : null}
      {tasks && openTask ? <TaskChips ids={touched} tasks={tasks} open={openTask} /> : null}
      {body}
      {tasks && openTask ? <TaskChips ids={named} tasks={tasks} open={openTask} /> : null}
      <PassedWords words={wordsPassed(message.parts)} />
      {generating ? <ImageGenerating /> : null}
    </>
  );
  const project = (() => {
    const id = message.parts.flatMap((part) => (part.type === "text" && part.response ? [part.response] : []))[0]
      ?.project_id;
    return id ? projects?.find((one) => one.id === id)?.name : undefined;
  })();
  const ticks = message.delivery ? <DeliveryTicks state={message.delivery} /> : null;
  const taken = useTaken(message);
  // The engine notes when the agent's own model did not answer and a fallback did.
  const fellBack = message.parts.some((part) => part.type === "notice" && part.code === "engine.fallback");
  const via = viaOf(message, thread?.channel?.id, channels);
  const viaMark = via ? <ViaMark via={via} /> : null;
  if (restartOnly && restartSuperseded) return null;
  if (author.kind === "agent" && !live && message.parts.length === 0) return null;
  return (
    <MailContext.Provider value={mailContext}>
      <View testID="chat-message" style={[s.wrap, activityOnly && s.activityWrap, mine ? s.mineWrap : s.theirsWrap]}>
        {author.kind === "person" ? (
          <View style={s.person}>
            <PersonAvatar person={author.id} name={author.name} size={26} />
            <View style={s.personBody}>{content}</View>
          </View>
        ) : event ? (
          <AgentEventCard message={message} name={name} project={project} openThread={openThread}>
            {content}
          </AgentEventCard>
        ) : (
          content
        )}
        {!anchor && marks}
        {mine ? (
          <>
            {message.waiting && queue ? (
              <WaitingControls
                message={message}
                actions={queue.actions}
                {...(queue.line ? { line: queue.line } : {})}
              />
            ) : null}
            <View style={[s.metaRow, { marginRight: 6 }]}>
              <Text style={s.meta}>{clock(message.created_at)}</Text>
              {viaMark}
              {ticks}
              {taken ? <TakenMark /> : null}
            </View>
          </>
        ) : !restartOnly && (hasText || message.model || message.delivery || via) ? (
          <View style={[s.metaRow, { marginLeft: author.kind === "person" ? 40 : 6 }]}>
            {thread?.engine && (message.run_id || message.model) ? (
              <EngineIcon engine={thread.engine} size={16} />
            ) : agent && !directMessage ? (
              <AgentAvatar name={agent.name} blob={agent.blob} id={agent.id} size={16} />
            ) : null}
            <Text numberOfLines={1} style={[s.meta, { flexShrink: 1 }]}>
              {[
                directMessage ? undefined : name,
                // One read from its own program says only which program.
                message.model === thread?.engine ? undefined : message.model,
                fellBack ? t("modelFallback") : undefined,
                clock(message.created_at),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            {viaMark}
            {ticks}
          </View>
        ) : null}
        {client && guide ? <ReactionGuide message={message} guide={guide} client={client} /> : null}
        {open?.kind === "text" ? (
          <MessageSheet
            reactions={
              reactionClient ? (
                <ReactionPicker client={reactionClient} message={message} close={() => setOpen(undefined)} />
              ) : null
            }
            text={words()}
            onClose={() => setOpen(undefined)}
          />
        ) : null}
        {open?.kind === "media" ? <MediaSheet item={open.item} onClose={() => setOpen(undefined)} /> : null}
        {open?.kind === "viewer" ? (
          <MediaViewer items={open.items} start={open.start} onClose={() => setOpen(undefined)} />
        ) : null}
      </View>
    </MailContext.Provider>
  );
}

const useStyles = makeStyles((theme) => ({
  wrap: { gap: 4, marginVertical: 5 },
  activityWrap: { marginVertical: 1 },
  mineWrap: { alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "82%" },
  theirsWrap: { alignSelf: "stretch", alignItems: "flex-start" },
  bubble: { paddingVertical: 11, paddingHorizontal: 14, overflow: "hidden" },
  anchor: { paddingBottom: 12, minWidth: 44 },
  marked: { paddingBottom: 15 },
  badge: { position: "absolute", bottom: 0, height: 24, justifyContent: "center" },
  // As in the panel: only the owner's words sit in a quiet bubble; the agent writes on the chat itself, full width.
  mineBox: {
    backgroundColor: theme.fillStrong,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 6,
  },
  theirs: { alignSelf: "stretch", paddingVertical: 0, paddingHorizontal: 0 },
  quiet: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
  },
  quietText: { color: theme.fgMuted, fontSize: 12 },
  mineText: { color: theme.fg, fontSize: 15, lineHeight: 21 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  meta: { color: theme.fgSubtle, fontSize: 11, fontFamily: theme.mono },
  person: { flexDirection: "row", alignItems: "flex-end", gap: 8, alignSelf: "stretch" },
  personBody: { flex: 1, minWidth: 0, gap: 4, alignItems: "flex-start" },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 36,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
    maxWidth: "88%",
  },
  lineText: { color: theme.fgMuted, fontSize: 13, flexShrink: 1 },
}));
