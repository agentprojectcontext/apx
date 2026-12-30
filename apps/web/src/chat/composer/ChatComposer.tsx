import type { Agent, CatalogEngine, Run, Thread } from "@apx/protocol";
import { draftKeys } from "@apx/protocol/client";
import { isInMessageQueue } from "@apx/protocol/message-queue";
import { Button, Composer, EngineIcon, IconButton, Icons, SegmentedControl, Tooltip } from "@apx/ui";
import { type KeyboardEvent, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MOD_ENTER } from "../../common/modKey.ts";
import { useEngineLabel } from "../../common/useEngineLabel.ts";
import { ModelChoicePicker } from "../../config/models/ModelPickers.tsx";
import { cancel, loadThread, makeChat, send } from "../../data/actions.ts";
import { openAside, useAsideOpen } from "../../data/aside.ts";
import { useCalls } from "../../data/calls.ts";
import { sendDirect, useChannels } from "../../data/channels.ts";
import { client } from "../../data/client.ts";
import { setThreadModel, transcribe } from "../../data/composer.ts";
import { draftOf, keepDraft, subscribeDrafts } from "../../data/drafts.ts";
import { isPending, isWorking } from "../../data/identity.ts";
import { choiceLabel, effectiveChoice, effortLabel, modelOf, splitRef, useModels } from "../../data/models.ts";
import { isNewChat } from "../../data/newChat.ts";
import { notify } from "../../data/notices.ts";
import { useData } from "../../data/state.ts";
import { useT } from "../../i18n/index.ts";
import { AsidePanel, AttachChips, ContextChips, FolderChip, MicWave, PlusMenu, QueueTray } from "../../lazy.ts";
import { go } from "../../shell/nav.ts";
import { usePanelMode } from "../../shell/panelMode.ts";
import { ContextChip } from "./ContextChip.tsx";
import { contextOf, contextRunOf, spentOf, usageStamp } from "./context.ts";
import { addRef, removeRef, restoreRefs, takeRefs, useContextRefs, withRefs } from "./contextRefs.ts";
import { composerMarks, isKnownMention } from "./marks.tsx";
import { usePendingDictation } from "./pendingDictation.ts";
import { useSlashMenu } from "./SlashMenu.tsx";
import { useThreadUsage } from "./usage.ts";
import { useAttachments } from "./useAttachments.ts";
import { useDictation } from "./useDictation.ts";
import { useDictationField } from "./useDictationField.ts";
import { useFileDrop } from "./useFileDrop.ts";
import { useWriteNext, writingNow } from "./writeNext.ts";

/**
 * The chat's composer, one line: + (files, a folder, audio, a skill, connectors, commands), the field, the mic
 * (dictates words into the field) and send; under it, its folder, the chat's model and how full the chat is. While the agent
 * works, Enter sends (its next step reads it) and
 * Ctrl/⌘+Enter puts it in line for when it finishes (DECISIONS.md#d-186).
 * A field starting with "/" opens the command and skill menu.
 * Files also arrive dragged or pasted. What is typed stays as the chat's draft until it is sent.
 * A new chat (see newChat.ts) is made with its first message; `onMade` then opens it (by default, where it was).
 * In a channel's room the owner picks, as in a contact's chat: tell the agent what to post there, or write it as is.
 */
export function ChatComposer({
  thread,
  agent,
  onMade = (id) => go.madeThread(thread.id, id),
  onSent,
  onNew = go.thread,
  prepare,
  offlineHint = true,
  placeholder,
  draftId = thread.id,
}: {
  thread: Thread;
  agent: Agent | undefined;
  onMade?: (id: string) => void;
  /** Told once words reached a chat already made, for a box that stands outside it. */
  onSent?: () => void;
  /** Embedded chats handle /new without navigating the full panel. */
  onNew?: (id: string) => void;
  /** Hide the repeated placeholder notice when the surrounding screen already explains the offline state. */
  offlineHint?: boolean;
  /** Runs before each message goes: the words to send (with what the screen adds), or null to keep them unsent. */
  prepare?: (words: string) => Promise<string | null>;
  /** The field's hint when the screen says more than "Write to <agent>" (a routine's chat). */
  placeholder?: string;
  /** Where what is not sent is kept, for a box that stays while its chat is made. */
  draftId?: string;
}) {
  const t = useT();
  const offline = useData((s) => s.connection === "offline");
  const queued = useData((s) =>
    (s.messages[thread.id] ?? []).some((m) => isInMessageQueue(m) && s.dispatching[m.id] === undefined),
  );
  const engine = useEngineLabel(thread.engine);
  const runsById = useData((s) => s.runs);
  const text = useSyncExternalStore(subscribeDrafts, () => draftOf(draftId));
  const setText = (v: string | ((cur: string) => string)) => {
    keepDraft(draftId, typeof v === "string" ? v : v(draftOf(draftId)));
  };
  const fresh = isNewChat(thread.id);
  // Files and voice notes of a new chat are uploaded to no chat yet; they go with its first message.
  const made = fresh ? undefined : thread.id;
  const files = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLInputElement>(null);
  const after = (cur: string, words: string) => (cur.trim() && words ? `${cur.trimEnd()} ${words}` : words || cur);
  const appendWords = (words: string) => setText((cur) => after(cur, words));
  const att = useAttachments(draftId, made);
  const box = useRef<HTMLDivElement>(null);
  // A recording that could not become words is attached instead, so nothing said is lost.
  // Send, asked while dictating: the chat it was asked in, which gets the message once its words are in.
  const [sendHeard, setSendHeard] = useState<string>();
  const gotWords = useRef(false);
  const { field, live, paint, composition, editing, snapshot, reset, preserveSelection } = useDictationField(
    draftId,
    text,
  );
  const pending = usePendingDictation(draftId, thread.id);
  const waiting = pending.state;
  const locked = waiting === "sending" || waiting === "unconfirmed" || waiting === "restore";
  const mic = useDictation(
    made,
    (words, final) => {
      if (final) gotWords.current = Boolean(words);
      paint(words, final);
    },
    (audio) => att.restore([audio]),
  );
  const micBusy = mic.state === "recording" || mic.state === "starting" || mic.state === "transcribing";
  // A group takes no files yet.
  const group = thread.kind === "group";
  // The call going on is in this chat: typing talks to it, and its microphone is the call's.
  const inCall = useCalls((s) => thread.kind === "call" && (s.live ?? s.status?.live) === thread.id);
  const addFiles = (picked: FileList) => {
    if (offline || group || inCall || locked) return;
    att.add(picked);
    if (micBusy) field.current?.focus();
  };
  const over = useFileDrop(box, addFiles);
  // A queued delegation is work the owner can stop too.
  const busy = isPending(thread.state);
  const room = thread.channel && !thread.channel.person_id ? thread.title : undefined;
  // A group on the owner's own phone that the agent may not speak in as them: only the owner writes there.
  const ownerOnly = useChannels((s) => {
    const c = room ? s.channels.find((x) => x.id === thread.channel?.id) : undefined;
    return c?.self_owner === true && c.rooms?.as_owner !== true;
  });
  const [chosen, setDirect] = useState(false);
  const direct = chosen || ownerOnly;
  const aside = useAsideOpen(thread.id);
  const agentName = agent?.name ?? t("composer.yourAgent");
  const shownAgents = useData((s) => s.agents);
  const members = useMemo(
    () => (group ? thread.agent_ids.flatMap((id) => (shownAgents[id] ? [shownAgents[id]] : [])) : undefined),
    [group, thread.agent_ids, shownAgents],
  );
  const slash = useSlashMenu({ thread, agent, members, text, setText, busy, onNew });
  const runs = useMemo(
    () =>
      Object.values(runsById)
        .filter((r: Run) => r.thread_id === thread.id)
        .sort((a, b) => b.started_at.localeCompare(a.started_at)),
    [runsById, thread.id],
  );
  // The simple panel leaves folders out, as it does projects.
  const folder =
    usePanelMode() === "advanced" && !group && !room && !inCall && !thread.about_task && thread.kind !== "call";
  const usage = useThreadUsage(fresh ? undefined : thread.id, usageStamp(runs));
  const refs = useContextRefs(draftId);
  // Audio files being turned into words for the field (not attached).
  const [hearing, setHearing] = useState(0);
  const transcribeAudio = (picked: Iterable<File>) => {
    for (const file of picked) {
      setHearing((n) => n + 1);
      void transcribe(file, made)
        .then((words) => words && appendWords(words))
        .finally(() => setHearing((n) => n - 1));
    }
  };

  // A new chat is made once: what is sent while it is being made waits.
  const making = useRef(false);
  const created = useRef<Thread | undefined>(undefined);
  // Resending a draft a failed send gave back reuses its key, so a message the core did save is not saved twice.
  const [sendKeys] = useState(draftKeys);
  const submit = (value: string, { queue }: { queue: boolean }) => {
    if (micBusy || waiting || making.current) return;
    // A command picked from the menu waits in the field: sent, it runs instead of going as words.
    const command = att.ready || refs.length ? undefined : slash.command(value);
    if (command) {
      setText("");
      return command();
    }
    if (att.uploading) return notify(t("composer.stillUploading"), "info");
    if (group && (att.ready || refs.length)) return notify(t("group.noFiles"), "info");
    if (room && direct && refs.length) return notify(t("ch.room.noFiles", { agent: agentName }), "info");
    const attachments = att.take();
    const added = takeRefs(draftId);
    const words = withRefs(value.trim() || (attachments.length ? t("composer.attachedOnly") : ""), added);
    if (!words) return;
    if (inCall) {
      // Typed during the call: the voice takes the words as said and answers aloud.
      att.restore(attachments);
      if (attachments.length) return notify(t("call.noFiles"), "info");
      setText("");
      void client.call("calls.say", { thread_id: thread.id, text: words }).catch(() => setText((cur) => cur || value));
      return;
    }
    if (room && direct) {
      att.restore(attachments);
      if (attachments.length) return notify(t("ch.room.noFiles", { agent: agentName }), "info");
      setText("");
      void sendDirect(thread.id, words).then((ok) => (ok ? loadThread(thread.id) : setText((cur) => cur || value)));
      return;
    }
    setText("");
    const draft = [draftId, words, ...attachments.map((a) => a.id)].join("\u0000");
    let key: string | undefined;
    // A send that fails gives the words and the files back, so nothing the owner wrote is lost.
    const giveBack = () => {
      if (!att.active()) return;
      if (key) sendKeys.giveBack(draft, key);
      setText((cur) => (cur ? `${value}\n\n${cur}` : value));
      att.restore(attachments);
      restoreRefs(draftId, added);
    };
    try {
      key = sendKeys.take(draft);
    } catch (e) {
      notify(t("error.send", { error: e instanceof Error ? e.message : String(e) }));
      return giveBack();
    }
    const sending = { attachments, queue };
    const deliver = (said: string) => {
      if (!fresh) return void send(thread.id, said, { ...sending, key }).then(() => onSent?.(), giveBack);
      making.current = true;
      void (async () => {
        try {
          // Keep the created chat on failure: retry sends the restored files without making another chat.
          const chat = created.current ?? (await makeChat(thread.id));
          created.current = chat;
          await send(chat.id, said, { ...sending, key });
          onMade(chat.id);
        } catch {
          giveBack();
        } finally {
          making.current = false;
        }
      })();
    };
    if (!prepare) return deliver(words);
    void prepare(words).then((said) => (said ? deliver(said) : giveBack()), giveBack);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of the dictation sends, with what is there then
  useEffect(() => {
    if (!sendHeard || mic.state !== "idle") return;
    const ready = gotWords.current && sendHeard === draftId && !offline && !att.chips.some((c) => c.error);
    if (ready && (att.uploading || hearing || editing)) return;
    setSendHeard(undefined);
    gotWords.current = false;
    if (ready) submit(draftOf(draftId), { queue: false });
  }, [mic.state, sendHeard, draftId, offline, att.chips, att.uploading, hearing, editing]);
  const pick = (input: HTMLInputElement | null) => input?.click();
  const toggleMic = () => {
    mic.toggle();
    field.current?.focus();
  };
  // After a pick in the + menu (which hands the focus back to +), typing goes on in the field, at its end.
  const backToField = () =>
    window.setTimeout(() => {
      const el = field.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  const writesNext = useWriteNext(thread.id);
  useEffect(() => {
    if (!writesNext) return;
    writingNow();
    field.current?.focus();
  }, [writesNext, field]);
  const lastModel = runs.find((r) => r.model)?.model;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (waiting) return e.key === "Enter";
    if (!micBusy && !sendHeard && slash.onKey(e)) return true;
    if ((micBusy || sendHeard) && e.key === "Enter") return true;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "u") {
      e.preventDefault();
      if (!offline && !group && !inCall) pick(files.current);
      return true;
    }
    return false;
  };

  const listening =
    mic.state === "recording"
      ? t("composer.listening")
      : mic.state === "starting"
        ? t("composer.micStarting")
        : mic.state === "transcribing"
          ? t("composer.transcribing")
          : undefined;
  const hint =
    offline && offlineHint
      ? t("composer.offline")
      : room
        ? t(direct ? "ch.room.writeMe" : "ch.room.writeAgent", { agent: agentName, room })
        : group
          ? t("group.placeholder", { name: thread.title })
          : (placeholder ?? t("composer.placeholder", { name: engine ?? agentName }));
  return (
    <div
      ref={box}
      onCompositionStart={() => composition(true)}
      onCompositionEnd={() => composition(false)}
      className={`chat__composer${over ? " is-dropping" : ""}${micBusy ? " is-dictating" : ""}`}
    >
      {aside && (
        <Suspense fallback={null}>
          <AsidePanel key={thread.id} thread={thread.id} agent={agentName} />
        </Suspense>
      )}
      {queued && (
        <Suspense fallback={null}>
          <QueueTray thread={thread.id} agent={agentName} />
        </Suspense>
      )}
      <input
        ref={files}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.currentTarget.files) addFiles(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={audio}
        type="file"
        accept="audio/*"
        multiple
        hidden
        onChange={(e) => {
          if (!micBusy) transcribeAudio(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
        }}
      />
      {waiting && (
        <div className="dictation-status composer__hearing" role="status">
          <span>
            {t(
              waiting === "failed"
                ? "composer.voiceRetry"
                : waiting === "unconfirmed"
                  ? "composer.voiceReceipt"
                  : waiting === "sending"
                    ? "composer.voiceSending"
                    : waiting === "files"
                      ? "composer.stillUploading"
                      : "composer.transcribing",
            )}
          </span>
          {(waiting === "slow" || waiting === "failed" || waiting === "unconfirmed") && (
            <Button variant="ghost" size="sm" disabled={offline} onClick={pending.retry}>
              {t("composer.retryVoice")}
            </Button>
          )}
          {waiting !== "sending" && waiting !== "restore" && (
            <IconButton
              label={t("composer.discardVoice")}
              size="sm"
              icon={<Icons.X size={14} />}
              onClick={pending.discard}
            />
          )}
        </div>
      )}
      {mic.state === "recording" && !live && mic.seconds >= 4 && (
        <span className="composer__hearing" role="status">
          {t("composer.voiceNoPreview")}
        </span>
      )}
      <Composer
        className="composer--slim"
        highlight={(value) => {
          if (!micBusy) return composerMarks(value, isKnownMention);
          if (!live || !value.endsWith(live)) return value;
          const split = value.length - live.length;
          return (
            <>
              {value.slice(0, split)}
              <span className="composer__live">{live}</span>
            </>
          );
        }}
        inputLabel={hint}
        // The one shortcut worth knowing while the agent works; its name stays the field's own.
        placeholder={
          listening ??
          (!offline && !direct && MOD_ENTER && isWorking(thread.state)
            ? t("composer.queueHint", { keys: MOD_ENTER })
            : hint)
        }
        labels={{ stop: t("composer.stop"), send: t("composer.send") }}
        sendHint={t(group ? "group.sendHint" : "composer.sendHint")}
        value={text}
        onValueChange={(v) => {
          sendKeys.edited();
          setText(v);
        }}
        // Files or context alone can go: the agent reads them.
        ready={(att.ready && !att.uploading) || refs.length > 0}
        disabled={offline || locked}
        busy={busy && !text.trim() && !att.ready && !refs.length}
        // While dictating the two buttons are stop, where the mic was, and send, where send or the agent's stop was.
        sendNow={
          micBusy || sendHeard || waiting
            ? {
                disabled: offline || mic.state === "starting" || Boolean(waiting),
                busy: sendHeard !== undefined || Boolean(waiting),
                onClick: () => {
                  if (
                    !prepare &&
                    !direct &&
                    !inCall &&
                    !group &&
                    !hearing &&
                    !editing &&
                    !text.trimStart().startsWith("/")
                  ) {
                    field.current?.focus();
                    mic.submit((audio, words) => {
                      pending.start(audio, words, snapshot(), preserveSelection, (id) => {
                        if (!field.current) return;
                        if (fresh) onMade(id);
                        else onSent?.();
                      });
                      reset();
                    });
                    return;
                  }
                  gotWords.current = false;
                  setSendHeard(draftId);
                  if (mic.state === "recording") toggleMic();
                },
              }
            : undefined
        }
        onStop={() => void cancel(thread.id)}
        onSubmit={submit}
        header={
          hearing > 0 || att.chips.length || refs.length ? (
            <>
              {hearing > 0 && (
                <span className="composer__hearing" role="status">
                  <Icons.Mic size={14} aria-hidden="true" />
                  {t("composer.transcribing")}
                </span>
              )}
              {refs.length > 0 && (
                <Suspense fallback={<div role="status">{refs.map((r) => r.label).join(", ")}</div>}>
                  <ContextChips refs={refs} onRemove={(r) => removeRef(draftId, r)} />
                </Suspense>
              )}
              {att.chips.length > 0 && (
                <Suspense fallback={<div role="status">{att.chips.map((chip) => chip.name).join(", ")}</div>}>
                  <AttachChips
                    chips={att.chips}
                    onRemove={(key) => {
                      att.remove(key);
                      if (micBusy) field.current?.focus();
                    }}
                  />
                </Suspense>
              )}
            </>
          ) : undefined
        }
        popup={micBusy ? null : slash.popup}
        onInputKeyDown={onKey}
        inputRef={field}
        inputAria={slash.aria}
        toolbar={
          <>
            {!group && (
              <Suspense
                fallback={
                  <IconButton
                    size="md"
                    shape="circle"
                    className="composer__plus"
                    label={t("composer.add")}
                    icon={<Icons.Plus size={16} />}
                    disabled
                  />
                }
              >
                <PlusMenu
                  thread={thread}
                  made={made}
                  disabled={offline}
                  filesOnly={micBusy || Boolean(sendHeard || waiting)}
                  direct={Boolean(thread.engine)}
                  connectors={slash.connectors}
                  onOpen={slash.loadConnectors}
                  onFiles={() => {
                    pick(files.current);
                    if (micBusy) window.setTimeout(() => field.current?.focus(), 0);
                  }}
                  onAudio={() => pick(audio.current)}
                  onSkill={() => {
                    slash.skills();
                    backToField();
                  }}
                  onHat={(tag) => {
                    setText((cur) => `@${tag} ${cur}`);
                    backToField();
                  }}
                  onConnector={(name) => {
                    slash.connector(name);
                    backToField();
                  }}
                  onCommands={() => {
                    slash.commands();
                    backToField();
                  }}
                  onContext={(ref) => {
                    addRef(draftId, ref);
                    backToField();
                  }}
                  onAside={fresh || thread.engine ? undefined : () => openAside(thread.id)}
                />
              </Suspense>
            )}
            {mic.state !== "unsupported" && !inCall && (
              <span className="composer__voice">
                {mic.state === "recording" && (
                  <Suspense fallback={null}>
                    <MicWave levels={mic.levels} seconds={mic.seconds} />
                  </Suspense>
                )}
                <IconButton
                  size="md"
                  shape="circle"
                  className={`composer__mic is-${waiting ? "transcribing" : mic.state}`}
                  label={mic.state === "recording" ? t("composer.dictateStop") : t("composer.dictate")}
                  icon={
                    mic.state === "transcribing" || waiting ? (
                      <Icons.LoaderCircle size={16} />
                    ) : mic.state === "recording" ? (
                      <Icons.Square size={11} fill="currentColor" />
                    ) : (
                      <Icons.Mic size={16} />
                    )
                  }
                  disabled={
                    offline ||
                    mic.state === "transcribing" ||
                    mic.state === "starting" ||
                    (mic.state === "idle" && (att.full || Boolean(sendHeard) || Boolean(waiting)))
                  }
                  onClick={toggleMic}
                />
              </span>
            )}
          </>
        }
      />
      <div className="chat__composer-foot">
        {folder && (
          <Suspense fallback={null}>
            <FolderChip thread={thread} made={made} />
          </Suspense>
        )}
        {room && ownerOnly && (
          <p className="chat__composer-hint">{t("ch.room.hint.mine", { agent: agentName, room })}</p>
        )}
        {room && !ownerOnly && (
          // What each choice does is said on hover, so the row keeps the choice beside the model.
          <Tooltip content={t(direct ? "ch.room.hint.me" : "ch.room.hint.agent", { agent: agentName, room })}>
            <span className="chat__roommode">
              <SegmentedControl
                size="sm"
                label={t("ch.room.who")}
                value={direct ? "me" : "agent"}
                onValueChange={(v) => setDirect(v === "me")}
                options={[
                  { value: "agent", label: t("ch.room.agentPosts", { agent: agentName }) },
                  { value: "me", label: t("ch.iWrite") },
                ]}
              />
            </span>
          </Tooltip>
        )}
        {room && <span className="composer__spacer" />}
        {!direct && !group && <ChatModel thread={thread} agent={agent} />}
        {!group && (
          <ContextChip
            context={contextOf(runs)}
            spent={spentOf(usage?.totals)}
            run={contextRunOf(runs)}
            thread={made}
            engine={Boolean(thread.engine)}
            totals={usage?.totals}
            model={lastModel}
            loading={!fresh && usage === undefined && !contextOf(runs)}
          />
        )}
      </div>
    </div>
  );
}

/** The chat's own model, tried before the agent's; "the agent's model" goes back to it. */
export function ChatModel({ thread, agent }: { thread: Thread; agent: Agent | undefined }) {
  const t = useT();
  const offline = useData((s) => s.connection !== "online");
  const catalog = useModels((s) => s.catalog);
  const config = useModels((s) => s.config);
  const own = thread.model_choice;
  const effective = effectiveChoice(own, agent?.model_choice, config);
  // The model by its own name (its provider's mark beside it) and how hard it thinks; the router alone by its route.
  const ref = effective.model ? splitRef(effective.model) : undefined;
  const text = ref
    ? (ref.model ?? catalog.find((e) => e.id === ref.engine)?.label ?? ref.engine)
    : choiceLabel(effective, catalog, config);
  const effort = effective.model && (ref?.effort ?? modelOf(effective.model, catalog)?.default_effort);
  return (
    <ModelChoicePicker
      label={t("composer.modelOfChat")}
      value={own ?? null}
      {...(agent?.model_choice ? { inherited: agent.model_choice } : {})}
      text={offline ? t("models.unavailable") : text}
      {...(effort && !offline ? { extra: <span className="composer__effort"> {effortLabel(effort)}</span> } : {})}
      slim
      disabled={offline}
      align="end"
      className={`composer__model${own ? " is-own" : ""}`}
      icon={ref ? <EngineIcon engine={ref.engine} size={14} /> : <Icons.Sparkles size={14} />}
      none={{
        title: t("composer.agentModel"),
        desc: t("composer.agentModelDesc", { name: agent?.name ?? t("composer.yourAgent") }),
        action: t("composer.backToAgentModel"),
      }}
      // A CLI's own session offers that CLI's models; any other chat, the model APIs agents run on.
      {...(thread.engine ? { only: (e: CatalogEngine) => e.id === thread.engine } : {})}
      onChange={(choice) => void setThreadModel(thread.id, choice)}
    />
  );
}
