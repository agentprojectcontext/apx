import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, InteractionManager, Pressable, StyleSheet, Text, View } from "react-native";
import { AnswerVisibility, useAnswerVisibility } from "./chat/answerVisibility";
import { draftOf, keepDraft } from "./chat/drafts";
import { latestPlan } from "./chat/media";
import { type CatalogEngine, choiceLabel, type ModelChoice } from "./chat/models";
import { isNewChat } from "./chat/newChat";
import { showsStartHint, type TranscriptRow, usageText, withDays } from "./chat/transcript";
import { useAttachments } from "./chat/useAttachments";
import { useDictation } from "./chat/useDictation";
import { useSlash } from "./chat/useSlash";
import { inLine, pendingChat } from "./chat/waiting";
import type { Creds } from "./creds";
import { dayLabel } from "./format";
import { channelIdentity, engineName, isPutAway, isWorking, routineName, threadContext } from "./hooks/chatSelectors";
import { continueSession, sessionState } from "./hooks/continueSession";
import { taskTalk } from "./hooks/taskTalk";
import { type TaskDetail, useTaskDetail } from "./hooks/useTaskDetail";
import { useThread } from "./hooks/useThread";
import type { Thread, Workspace } from "./hooks/useWorkspace";
import { t } from "./i18n";
import {
  atName,
  draftKeys,
  failedAnswer,
  hatName,
  hatsOf,
  type Message,
  offersHats,
  type RoutineRun,
  runBlob,
  supersededRestarts,
  withOthers,
} from "./protocol";
import { FromTask } from "./tasks/FromTask";
import { messageOfStage, talkHint } from "./tasks/talkOf";
import { HINT_KEY } from "./tasks/taskWords";
import { BrowserConsents } from "./ui/BrowserConsents";
import { ChatComposer } from "./ui/ChatComposer";
import { ChatMenu } from "./ui/ChatMenu";
import { ChatMessage } from "./ui/ChatMessage";
import { ComputerProgress } from "./ui/chat/ComputerProgress";
import { FailedAnswer } from "./ui/chat/FailedAnswer";
import { HatPill, HatSheet } from "./ui/chat/HatSheet";
import { PostComments } from "./ui/chat/PostComments";
import { QueueTray } from "./ui/chat/QueueTray";
import { RoutineRunsSheet, runWhen } from "./ui/chat/RoutineRunsSheet";
import { CameFrom, formerLine, SessionMove } from "./ui/chat/SessionMove";
import { SlashMenu } from "./ui/chat/SlashMenu";
import { EngineIcon } from "./ui/EngineIcon";
import { Icon } from "./ui/Icon";
import {
  ActivityPill,
  AgentAvatar,
  BottomSheet,
  Button,
  EmptyState,
  Fade,
  HatMark,
  IconButton,
  ListRow,
  Page,
  Spinner,
  type TopAction,
  TopBar,
} from "./ui/kit";
import { OpenChat } from "./ui/Markdown";
import { ModelSheet } from "./ui/ModelSheet";
import { MediaClient } from "./ui/media/context";
import { PersonAvatar } from "./ui/PersonAvatar";
import { useQuickReactions } from "./ui/QuickReactions";
import { makeStyles, useTheme } from "./ui/theme";

/** Where to show a chat from: one of its messages, or a moment. */
export type ChatSpot = string | { at: string };

const UNREAD = () => Promise.reject(new Error("no task to read"));

export function ChatScreen({
  creds,
  onUnpair,
  base,
  focus,
  data,
  onBack,
  onSwitch,
  onNewChat,
  make,
  onMade,
  onOpenThread,
  onOpenTask,
  routineRuns,
  onOpenRun,
  onRoutine,
  refreshInputs,
  loadTask = UNREAD,
  write,
}: {
  creds: Creds;
  onUnpair: () => void;
  /** The chat as the list knows it, until the live one loads. */
  base: Thread;
  /** A message to scroll to and light for a moment once it is loaded (a shared file's), or the moment to show it from. */
  focus?: ChatSpot;
  data: Workspace;
  onBack: () => void;
  onSwitch: () => void;
  onNewChat: () => void;
  /** Makes a new chat (see chat/newChat.ts) in the core, as its first message goes. */
  make: (base: Thread) => Promise<Thread>;
  /** Opens the chat a new one became. */
  onMade: (thread: Thread) => void;
  /** Opens another chat by id: a delegation's or a consult's, from its card. */
  onOpenThread?: (id: string) => void;
  onOpenTask?: (id: string) => void;
  /** A routine's runs, newest first, for the picker of a routine's chat. */
  routineRuns?: (routineId: string, limit?: number) => Promise<RoutineRun[]>;
  /** Shows another chat in this one's place: a routine's other run, the one its task goes on in. */
  onOpenRun?: (id: string) => void;
  /** Opens a routine's page. */
  onRoutine?: (routineId: string) => void;
  refreshInputs?: () => Promise<void>;
  /** Reads a task, to know which of its chats goes on. */
  loadTask?: (id: string) => Promise<TaskDetail>;
  /** Opened to write in it, from a task. */
  write?: boolean | undefined;
}) {
  const theme = useTheme();
  const s = useStyles();
  const live = useThread(creds, base.id, onUnpair, refreshInputs);
  const thread = (live.thread as Thread | undefined) ?? base;
  // One of a task's chats: the one it is written in now has the box, an earlier one leads there (DECISIONS.md#d-355).
  const work = data.tasks.find(
    (item) => item.id === (thread.task_id ?? thread.about_task) || item.thread_id === thread.id,
  );
  const { detail } = useTaskDetail(work?.id, work?.activity_at, loadTask);
  const talk = work && taskTalk(work, data, detail);
  const here = talk?.thread.id === thread.id;
  const earlier = talk && detail && !here && !thread.engine && !thread.parent_id ? talk : undefined;
  const writes = here || (!earlier && thread.owner_writes !== false);
  const from = data.tasks.find((item) => item.id === thread.from_task);
  const agent = data.agents.find((item) => item.id === thread.agent_ids[0]);
  // Kept to read: it still shows who answered there, a hat now, and goes on with its project's one agent.
  const were = thread.former ? data.former.filter((item) => thread.agent_ids.includes(item.id)) : [];
  const face = agent ?? were[0];
  const agents = were.length ? [...data.agents, ...were] : data.agents;
  const heir = data.projects.find((item) => item.id === were[0]?.project_id)?.hats;
  const contact = channelIdentity(thread, data);
  const hats = thread.hat || offersHats(thread, data.projects, agent) ? hatsOf(data.former, thread.project_id) : [];
  const hat = thread.hat ? data.former.find((item) => item.id === thread.hat) : undefined;
  const wearing = hat ? hatName(hat) : t(thread.hat ? "hatGone" : "hatNone");
  // An engine session speaks as its engine; the agent that opened it is only who started it (DECISIONS.md#d-274).
  const startedBy = thread.engine && thread.parent_id && agent ? { agent, from: thread.parent_id } : undefined;
  // A routine's chat is one of its runs: its header names the routine and which run, and switches to another.
  const routineId = thread.kind === "routine" ? thread.routine_id : undefined;
  const routine = routineId ? data.routines.find((item) => item.id === routineId) : undefined;
  const blob = runBlob(thread, face, routine ? data.former.find((a) => a.id === routine.agent_id) : undefined);
  const speaker = blob === "base-robot" && face ? { ...face, blob, name: t("genericAgent") } : face;
  const speakers = speaker && speaker !== face ? agents.map((a) => (a.id === speaker.id ? speaker : a)) : agents;
  const name = thread.engine ? engineName(thread.engine) : (speaker?.name ?? thread.title);
  // Its task is the page behind: the chat says who it is with, and under it which task.
  const ofWork = work && !thread.engine && !thread.parent_id ? work : undefined;
  const title = routineId ? (routine?.name ?? routineName(thread)) : ofWork ? name : thread.title || name;
  const fresh = isNewChat(base.id);
  // What is typed stays as the chat's draft until it is sent.
  const [text, setTextNow] = useState(() => draftOf(base.id));
  useEffect(() => keepDraft(base.id, text), [base.id, text]);
  const setText = (value: string) => {
    keepDraft(base.id, value);
    setTextNow(value);
  };
  const [sheet, setSheet] = useState<"model" | "menu" | "attach" | "runs" | "browser" | "hat">();
  // Files of a new chat are uploaded to no chat yet; they go with its first message.
  const files = useAttachments(live.client, fresh ? undefined : base.id);
  const list = useRef<FlatList<TranscriptRow>>(null);
  const answers = useAnswerVisibility(list);
  const reactions = useQuickReactions(answers.viewport, thread.id);
  // The messages are drawn once the screen has slid in: the slide starts at once instead of after the whole list.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const later = InteractionManager.runAfterInteractions(() => setSettled(true));
    return () => later.cancel();
  }, []);
  // What waits for the agent's next turn sits below the chat, in the order it will run, not where it was written.
  const line = useMemo(() => inLine(live.messages), [live.messages]);
  const { pending, transcript } = useMemo(() => pendingChat(live.messages, writes), [live.messages, writes]);
  const rows = useMemo(() => withDays(transcript).reverse(), [transcript]);
  const queue = useMemo(() => ({ actions: live.waiting }), [live.waiting]);
  // Someone else waits for an answer that failed; the notice about it leads here.
  const failed = useMemo(
    () => (withOthers(thread) && !thread.archived ? failedAnswer(live.messages) : undefined),
    [thread, live.messages],
  );
  // Its card goes once somebody answers: what was said instead is what to see, and the list would stay where it was.
  const { goToLatest } = answers;
  const offered = useRef(false);
  useEffect(() => {
    if (offered.current && !failed) requestAnimationFrame(goToLatest);
    offered.current = Boolean(failed);
  }, [failed, goToLatest]);
  const failedRun = failed && live.messages.find((m) => m.id === failed.message_id)?.run_id;
  const planAt = useMemo(() => latestPlan(live.messages), [live.messages]);
  const restarted = useMemo(() => supersededRestarts(live.messages), [live.messages]);
  const mailChannels = useMemo(
    () => new Set(data.channels.filter((c) => c.type === "email").map((c) => c.id)),
    [data.channels],
  );
  const movedTo = useCallback((id: string) => data.threads.find((item) => item.id === id)?.moved_to, [data.threads]);
  const [flash, setFlash] = useState<string>();
  const focused = useRef(false);
  useEffect(() => {
    if (!focus || focused.current || !settled) return;
    const spot = typeof focus === "string" ? focus : messageOfStage({ done_at: focus.at }, live.messages);
    const index = rows.findIndex((row) => row.kind !== "day" && row.message.id === spot);
    if (index < 0) return;
    focused.current = true;
    setFlash(spot);
    requestAnimationFrame(() => list.current?.scrollToIndex({ index, viewPosition: 0.5 }));
  }, [focus, rows, settled, live.messages]);
  useEffect(() => {
    if (!flash) return;
    const off = setTimeout(() => setFlash(undefined), 2000);
    return () => clearTimeout(off);
  }, [flash]);
  const working = isWorking(live.state);
  const engine = thread.engine === "claude" || thread.engine === "codex" ? thread.engine : undefined;
  // A new chat keeps the model picked in it until it is made.
  const [freshChoice, setFreshChoice] = useState<ModelChoice>();
  const choice = fresh ? freshChoice : (thread as { model_choice?: ModelChoice }).model_choice;
  const [making, setMaking] = useState(false);
  const [sendKeys] = useState(draftKeys);
  const effective = choice ?? agent?.model_choice;
  const send = (value = text) => {
    if (making || !live.online || files.items.some((item) => !item.id)) return;
    const carried = files.items;
    files.take();
    const attachments = carried.flatMap((item) => item.id ?? []);
    // The core wants words with every message; files alone say so, as the panel does.
    const words = value.trim() || (attachments.length ? t("attachedOnly") : "");
    if (!words) return;
    setText("");
    const draft = [base.id, words, ...attachments].join("\u0000");
    const key = sendKeys.take(draft);
    if (!fresh)
      return void live.send(words, attachments, key).catch(() => {
        // Sent again as it is, the draft keeps its key: a message the core did save is not saved twice.
        sendKeys.giveBack(draft, key);
        // Back with all it carried, over what was written since.
        setText([words, draftOf(base.id)].filter(Boolean).join("\n\n"));
        files.restore(carried);
      });
    setMaking(true);
    make(base).then(
      async (made) => {
        if (freshChoice)
          await live.client
            .call("threads.model", { thread: made.id, model_choice: freshChoice })
            .catch(() => undefined);
        // The chat is made: words a send then refuses wait in its own draft.
        await live.client
          .callOnce(
            "threads.send",
            { thread: made.id, text: words, ...(attachments.length ? { attachments } : {}) },
            key,
          )
          .catch(() => {
            sendKeys.giveBack([made.id, words].join("\u0000"), key);
            keepDraft(made.id, words);
          });
        onMade(made);
      },
      (error: unknown) => {
        setMaking(false);
        setText(words);
        files.restore(carried);
        Alert.alert(t("couldNotCreateChat"), error instanceof Error ? error.message : String(error));
      },
    );
  };
  const voice = useDictation(base.id, live.client, live.online, fresh ? undefined : base.id, (words, sendNow) => {
    const combined = [text.trimEnd(), words].filter(Boolean).join(" ");
    sendKeys.edited();
    setText(combined);
    if (sendNow) send(combined);
  });
  const slash = useSlash({
    client: live.client,
    thread: base.id,
    project: thread.project_id,
    direct: Boolean(thread.engine),
    fresh,
    busy: working,
    text,
    setText,
    onNew: onNewChat,
    onModel: () => setSheet("model"),
    onStop: () => void live.stop(),
  });
  const loadCatalog = useCallback(
    async () => (await live.client.call("models.list", {})).engines as CatalogEngine[],
    [live.client],
  );
  const doing = t(live.messages.at(-1)?.author.kind === "user" ? "isWorking" : "isAnswering", { name });
  const status = !live.online
    ? t("reconnecting")
    : working
      ? doing
      : live.state === "input-required"
        ? t("waitsForYourAnswer")
        : routineId
          ? runWhen(thread.updated_at)
          : // A hat says enough of where it is.
            work?.title ||
            (hats.length && data.projects.find((item) => item.id === thread.project_id)?.name) ||
            threadContext(thread, data);
  const avatar = engine ? (
    <EngineIcon engine={engine} size={30} />
  ) : (
    <AgentAvatar name={name} blob={blob} id={face?.id} size={30} hat={hat?.look} />
  );
  const actions: TopAction[] = [
    ...(ofWork
      ? []
      : [
          routineId
            ? { icon: "History" as const, label: t("rtPickRun", { name: title }), onPress: () => setSheet("runs") }
            : { icon: "SquarePen" as const, label: t("newChat"), onPress: onNewChat },
        ]),
    // A new chat has nothing to rename, archive or delete until its first message makes it.
    ...(fresh ? [] : [{ icon: "MoreHorizontal" as const, label: t("chatOptions"), onPress: () => setSheet("menu") }]),
  ];
  // Where the conversation starts: the header has no room for it beside the hat.
  const follows = thread.follows ? (
    <View style={s.follows}>
      <CameFrom from={thread.follows} label={t("follows")} openThread={onOpenThread} />
    </View>
  ) : null;
  return (
    <Page composer onTouchStart={reactions.close}>
      <TopBar title={title} back={onBack} actions={actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            ofWork
              ? t("tkSeeTask")
              : routineId
                ? t("rtPickRun", { name: title })
                : hat
                  ? t("agentInHat", { name, hat: hatName(hat) })
                  : name
          }
          onPress={ofWork ? onBack : routineId ? () => setSheet("runs") : onSwitch}
          style={s.who}
        >
          <View>
            {engine ? (
              <EngineIcon engine={engine} size={30} />
            ) : contact ? (
              <PersonAvatar person={contact.person} name={contact.name} size={30} channel={contact.type} />
            ) : (
              <AgentAvatar
                name={name}
                blob={blob}
                id={face?.id}
                size={30}
                hat={hat?.look ?? (hats.length ? null : undefined)}
              />
            )}
            {/* On a person it would cover their channel and read as them being online. */}
            {live.online && !contact ? <View testID="connected" style={s.dot} /> : null}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={s.title}>
              {title}
            </Text>
            <View style={s.status}>
              {working ? <Spinner size={11} /> : null}
              <Text
                numberOfLines={1}
                style={[s.statusText, routineId && !working && s.whole]}
                accessibilityLiveRegion="polite"
              >
                {status}
              </Text>
              {startedBy && !working ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={t("startedBy", { name: startedBy.agent.name })}
                  onPress={() => onOpenThread?.(startedBy.from)}
                  disabled={!onOpenThread}
                  style={s.startedBy}
                >
                  <AgentAvatar
                    name={startedBy.agent.name}
                    blob={startedBy.agent.blob}
                    id={startedBy.agent.id}
                    size={14}
                  />
                  <Text numberOfLines={1} style={s.startedByText}>
                    {t("startedBy", { name: startedBy.agent.name })}
                  </Text>
                </Pressable>
              ) : null}
              {(thread.hat || (hats.length && !fresh)) && !working ? (
                <HatPill look={hat?.look} name={wearing} onPress={() => setSheet("hat")} />
              ) : null}
              {thread.promoted_from && !thread.from_task && !working ? (
                <CameFrom from={thread.promoted_from} openThread={onOpenThread} />
              ) : null}
            </View>
          </View>
        </Pressable>
      </TopBar>
      {from ? <FromTask task={from} open={onOpenTask} /> : null}
      {!settled ? (
        <View style={s.empty} />
      ) : showsStartHint({ rows: rows.length, working, fresh, loaded: Boolean(live.thread) }) ? (
        <View style={s.empty}>
          <EmptyState icon="MessageCircle" title={t("chatWith", { name })} body={t("chatStartHint")} />
          {follows}
        </View>
      ) : thread.channel?.post && live.client ? (
        <MediaClient.Provider value={live.client}>
          <PostComments
            client={live.client}
            thread={thread.id}
            messages={live.messages}
            agent={name}
            publishes={data.channels.find((c) => c.id === thread.channel?.id)?.publishes !== false}
          />
        </MediaClient.Provider>
      ) : (
        <OpenChat.Provider value={onOpenThread}>
          <MediaClient.Provider value={live.client}>
            <AnswerVisibility.Provider value={answers.focus}>
              <View
                ref={answers.viewport}
                style={s.messages}
                onLayout={() => {
                  reactions.close();
                  answers.reveal();
                }}
                collapsable={false}
              >
                <FlatList
                  ref={list}
                  inverted
                  maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 1 }}
                  data={rows}
                  keyExtractor={(row) => (row.kind === "day" ? row.key : row.message.id)}
                  // Rows not drawn yet have no size: jump near by the average, then aim again.
                  onScrollToIndexFailed={({ index, averageItemLength }) => {
                    list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
                    setTimeout(() => list.current?.scrollToIndex({ index, viewPosition: 0.5 }), 120);
                  }}
                  onScroll={(e) => {
                    reactions.close();
                    answers.onScroll(e);
                  }}
                  onScrollBeginDrag={answers.onScrollBeginDrag}
                  scrollEventThrottle={16}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  contentContainerStyle={s.transcript}
                  // The list is inverted: its header sits below the newest message, where the panel shows activity.
                  ListHeaderComponent={
                    working ? (
                      <ActivityPill label={doing} from={avatar} />
                    ) : live.state === "input-required" ? (
                      <ActivityPill tone="danger" label={t("isWaitingForYou", { name })} />
                    ) : failed && live.client ? (
                      <FailedAnswer
                        key={failed.message_id}
                        client={live.client}
                        thread={thread.id}
                        agent={name}
                        name={contact?.name ?? thread.title}
                        alone={Boolean(failedRun && live.alone[failedRun])}
                        model={choiceLabel(effective, [], t, t("router"))}
                        onModel={() => setSheet("model")}
                      />
                    ) : null
                  }
                  ListHeaderComponentStyle={s.activity}
                  ListFooterComponent={follows}
                  renderItem={({ item }) =>
                    item.kind === "day" ? (
                      <Text style={s.day}>{dayLabel(item.at)}</Text>
                    ) : thread.kind === "routine" &&
                      item.message.author.kind === "user" &&
                      item.message.id === live.messages[0]?.id ? (
                      <RoutinePrompt name={routineName(thread)} message={item.message} />
                    ) : (
                      <View style={item.message.id === flash ? s.flash : undefined}>
                        <ChatMessage
                          quickReact={reactions.open}
                          message={item.message}
                          agents={speakers}
                          waiting={live.state === "input-required"}
                          runState={live.state}
                          runStates={live.runStates}
                          thread={thread}
                          projects={data.projects}
                          former={data.former}
                          last={item.message.id === live.messages.at(-1)?.id}
                          client={live.client}
                          // A card in a chat the owner only looks at has no buttons to write with.
                          {...(writes && { send: (words: string) => live.send(words) })}
                          respond={live.respond}
                          goOn={(thread, mode) => live.client.call("threads.go_on", { thread, mode })}
                          continueSession={(session) => continueSession(live.client, session)}
                          sessionState={(session) => sessionState(live.client, session)}
                          {...(onOpenThread ? { openThread: onOpenThread } : {})}
                          {...(onOpenThread && writes
                            ? { hatChat: { thread, projects: data.projects, agents, openThread: onOpenThread } }
                            : {})}
                          {...(onOpenTask ? { tasks: data.tasks, openTask: onOpenTask } : {})}
                          movedTo={movedTo}
                          mailChannels={mailChannels}
                          channels={data.channels}
                          queue={queue}
                          showPlan={item.message.id === planAt}
                          restartSuperseded={restarted.has(item.message.id)}
                        />
                      </View>
                    )
                  }
                />
                {reactions.bubble}
                <Fade edge="bottom" />
                {answers.showLatest ? (
                  <IconButton icon="ArrowDown" label={t("goToLatest")} onPress={answers.goToLatest} style={s.latest} />
                ) : null}
              </View>
            </AnswerVisibility.Provider>
          </MediaClient.Provider>
        </OpenChat.Provider>
      )}
      {live.computer ? <ComputerProgress stage={live.computer} /> : null}
      {live.error ? <Text style={s.error}>{live.error}</Text> : null}
      {/* What waits for the agent's next turn sits on the composer, in the order it will run. */}
      {thread.channel?.post ? null : earlier ? (
        <View style={s.readOnly}>
          <Text style={s.readOnlyText}>{t("tkEarlierChat")}</Text>
          <Button
            label={t("tkEarlierChatNow", { name: earlier.name })}
            size="sm"
            variant="secondary"
            onPress={() => onOpenRun?.(earlier.thread.id)}
          />
        </View>
      ) : !writes ? (
        // The core decides where the owner writes (DECISIONS.md#d-311).
        <View style={s.readOnly}>
          <View style={s.readOnlyLine}>
            {thread.former ? null : <Icon name="Users" size={14} color={theme.fgMuted} />}
            <Text style={s.readOnlyText}>
              {thread.former
                ? formerLine(were)
                : thread.engine && agent
                  ? t("readOnlyEngine", { engine: name, name: agent.name })
                  : t("readOnlyChat")}
            </Text>
          </View>
          {/* A delegated session's "Make it my session", or where it goes on (DECISIONS.md#d-322). */}
          <SessionMove
            thread={thread}
            client={live.client}
            onMade={onMade}
            openThread={onOpenThread}
            goesOnWith={data.agents.find((item) => item.id === heir)?.name}
          />
        </View>
      ) : isPutAway(thread, live.state) ? (
        <View style={s.readOnly}>
          <View style={s.readOnlyLine}>
            <Icon name="Archive" size={14} color={theme.fgMuted} />
            <Text style={s.readOnlyText}>{t("archivedChat")}</Text>
          </View>
          <Button
            label={t("unarchiveChat")}
            size="sm"
            variant="secondary"
            onPress={() =>
              void live.client
                .call("threads.update", { thread: thread.id, archived: false })
                .catch((error) =>
                  Alert.alert(t("couldNotUnarchive"), error instanceof Error ? error.message : String(error)),
                )
            }
          />
        </View>
      ) : (
        <>
          <QueueTray key={thread.id} pending={pending} line={line} name={name} actions={live.waiting} />
          <SlashMenu rows={slash.rows} onPick={slash.pick} />
          <ChatComposer
            text={text}
            onChangeText={(value) => {
              sendKeys.edited();
              setText(value);
            }}
            onSend={() => (!files.items.length && slash.runTyped()) || send()}
            onStop={() => void live.stop()}
            onAttach={() => setSheet("attach")}
            write={write}
            attachments={files.items}
            onRemoveAttachment={files.remove}
            voice={voice}
            onModel={() => setSheet("model")}
            online={live.online && !making}
            busy={working}
            stopping={live.stopping}
            agentName={name}
            {...(work && talk && here ? { hint: t(HINT_KEY[talkHint(work, talk.own)], { name }) } : {})}
            model={engine ? engineName(engine) : choiceLabel(effective, [], t, t("router"))}
            usage={usageText(live.usage)}
          />
        </>
      )}
      {sheet === "attach" ? (
        <BottomSheet title={t("attach")} onClose={() => setSheet(undefined)}>
          {(
            [
              ["attachPhotos", "Image", files.pickPhotos],
              ["attachCamera", "Camera", files.takePhoto],
              ["attachFile", "Paperclip", files.pickFiles],
            ] as const
          ).map(([label, icon, run]) => (
            <ListRow
              key={label}
              label={t(label)}
              leading={<Icon name={icon} size={18} color={theme.fgMuted} />}
              chevron={false}
              onPress={() => {
                setSheet(undefined);
                void run();
              }}
            />
          ))}
          {hats.length ? (
            <ListRow
              label={t("hatRow")}
              detail={wearing}
              leading={<HatMark look={(hat ?? hats[0])?.look ?? { shape: "" }} size={24} />}
              onPress={() => setSheet("hat")}
            />
          ) : null}
        </BottomSheet>
      ) : null}
      {sheet === "hat" ? (
        <HatSheet
          agent={name}
          hats={hats}
          current={thread.hat}
          onClose={() => setSheet(undefined)}
          onPick={(hat) => {
            // A chat not made yet names it in its first message.
            const picked = fresh && hats.find((item) => item.id === hat);
            if (picked) return setText(`@${atName(picked)} ${text}`);
            void live.client.call("threads.hat", { thread: thread.id, hat }).catch(() => Alert.alert(t("hatFailed")));
          }}
        />
      ) : null}
      {sheet === "browser" ? (
        <BrowserConsents
          client={live.client}
          thread={base.id}
          agents={data.agents}
          threads={data.threads}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
      {sheet === "runs" ? (
        <RoutineRunsSheet
          thread={thread}
          threads={data.threads}
          name={title}
          {...(routineRuns ? { loadRuns: routineRuns } : {})}
          onPick={(id) => onOpenRun?.(id)}
          {...(routineId && routine && onRoutine ? { onRoutine: () => onRoutine(routineId) } : {})}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
      {sheet === "model" ? (
        <ModelSheet
          current={choice}
          agentName={agent?.name ?? name}
          engine={thread.engine}
          loadCatalog={loadCatalog}
          onClose={() => setSheet(undefined)}
          onPick={(picked) => {
            setSheet(undefined);
            if (fresh) return setFreshChoice(picked ?? undefined);
            void live
              .setModel(picked)
              .catch((error) =>
                Alert.alert(t("couldNotChangeModel"), error instanceof Error ? error.message : String(error)),
              );
          }}
        />
      ) : null}
      {sheet === "menu" ? (
        <ChatMenu
          thread={thread}
          onClose={() => setSheet(undefined)}
          onSwitch={onSwitch}
          onBrowser={() => setSheet("browser")}
          hat={hats.length ? { look: (hat ?? hats[0])?.look, name: wearing, pick: () => setSheet("hat") } : undefined}
          update={async (patch) => {
            await live.client.call("threads.update", { thread: thread.id, ...patch });
          }}
          remove={async () => {
            await live.client.call("threads.delete", { thread: thread.id });
            onBack();
          }}
        />
      ) : null}
    </Page>
  );
}

/** A routine run opens with the routine's instructions: folded, so what the agent told stands out. */
function RoutinePrompt({ name, message }: { name: string; message: Message }) {
  const theme = useTheme();
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const text = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen((v) => !v)}
      style={s.routine}
    >
      <View style={s.routineHead}>
        <Icon name="Clock" size={14} color={theme.fgMuted} />
        <Text numberOfLines={1} style={s.routineLabel}>
          {t("routineInstructions", { name })}
        </Text>
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={theme.fgSubtle} />
      </View>
      {open ? <Text style={s.routineText}>{text}</Text> : null}
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  // The message a shared file led to, lit for a moment.
  flash: { borderRadius: theme.radiusMd, backgroundColor: theme.brandSoft },
  who: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 9 },
  dot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.brand,
    borderWidth: 2,
    borderColor: theme.sidebar,
  },
  title: { color: theme.fg, fontSize: 16, fontWeight: "600" },
  status: { flexDirection: "row", alignItems: "center", gap: 4 },
  statusText: { color: theme.fgMuted, fontSize: 12, flexShrink: 1 },
  // The day of the run stays whole; a long hat beside it is what gets cut.
  whole: { flexShrink: 0 },
  follows: { alignItems: "center", paddingVertical: 10 },
  startedBy: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: theme.fill,
    flexShrink: 0,
  },
  startedByText: { color: theme.fgMuted, fontSize: 11 },
  messages: { flex: 1 },
  latest: {
    position: "absolute",
    bottom: 12,
    alignSelf: "center",
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: `${theme.surface}cc`,
    borderWidth: 1,
    borderColor: theme.border,
    elevation: 4,
  },
  transcript: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16 },
  empty: { flex: 1, justifyContent: "center" },
  activity: { paddingTop: 6 },
  day: { alignSelf: "center", color: theme.fgSubtle, fontSize: 12, paddingVertical: 8 },
  routine: { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border, borderRadius: 12, marginVertical: 6 },
  routineHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  routineLabel: { flex: 1, color: theme.fgMuted, fontSize: 13 },
  routineText: { color: theme.fgMuted, fontSize: 13, lineHeight: 19, paddingHorizontal: 12, paddingBottom: 12 },
  error: { color: theme.danger, paddingHorizontal: 16, paddingVertical: 4, fontSize: 12 },
  readOnly: {
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  readOnlyLine: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  readOnlyText: { color: theme.fgMuted, fontSize: 13, flexShrink: 1 },
}));
