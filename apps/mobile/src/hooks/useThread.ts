import { randomUUID } from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ModelChoice } from "../chat/models";
import type { Creds } from "../creds";
import {
  type Answer,
  ApxClient,
  ApxError,
  type ApxSocket,
  answerLost,
  answersAlone,
  type CoreEvent,
  isInMessageQueue,
  type Message,
  type Thread,
} from "../protocol";

type Usage = { context?: number; window?: number };
/** How long a chat shows the computer ready before the chip goes. */
const READY_SHOWN_MS = 4000;
/** The newest run that reported how full the chat is. */
const usageOf = (runs: Array<{ started_at: string; usage?: Usage }>) =>
  [...runs].sort((a, b) => textOrder(b.started_at, a.started_at)).find((run) => run.usage?.context)?.usage;

import { APP_CLIENT } from "../appInfo";
import { isNewChat } from "../chat/newChat";
import { movedRuns } from "../chat/waiting";
import { textOrder } from "../format";
import { t } from "../i18n";
import type { ComputerStage } from "../ui/chat/ComputerProgress";
import { isWorking } from "./chatSelectors";
import { respondToInput } from "./respondToInput";

function upsert(messages: Message[], message: Message, matchOptimistic = true): Message[] {
  const realText =
    matchOptimistic &&
    !message.id.startsWith("local_") &&
    !messages.some((item) => item.id === message.id) &&
    message.author.kind === "user"
      ? message.parts.find((part) => part.type === "text")?.text
      : undefined;
  // A streamed acknowledgement replaces one pending send, never every send with the same words.
  const optimistic = realText
    ? messages.find(
        (item) =>
          item.id.startsWith("local_") && item.parts.some((part) => part.type === "text" && part.text === realText),
      )
    : undefined;
  return [...messages.filter((item) => item.id !== message.id && item.id !== optimistic?.id), message].sort(
    (a, b) => a.seq - b.seq,
  );
}

function settleQueued(current: Message[], message: Message): Message[] {
  return current.some((m) => m.id === message.id && isInMessageQueue(m)) ? upsert(current, message, false) : current;
}

/** What each chat showed when it was last left, so opening it again draws at once while the core is asked. */
const seen = new Map<string, { messages: Message[]; thread?: Thread }>();
const SEEN_MAX = 20;
function remember(threadId: string, entry: { messages: Message[]; thread?: Thread }) {
  seen.delete(threadId);
  seen.set(threadId, entry);
  if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value as string);
}

/** Subscribe before loading, fold streamed messages, and reconnect after interruptions. */
function useThreadFeed(client: ApxClient, threadId: string, onUnpair: () => void) {
  const [messages, showMessages] = useState<Message[]>([]);
  const messagesNow = useRef<Message[]>([]);
  // Fold events immediately: React may batch rendering, but recovery must follow wire order.
  const setMessages = useCallback((update: Message[] | ((current: Message[]) => Message[])) => {
    const next = typeof update === "function" ? update(messagesNow.current) : update;
    messagesNow.current = next;
    showMessages(next);
  }, []);
  const [online, setOnline] = useState(false);
  const [state, setState] = useState("idle");
  const [error, setError] = useState("");
  const [thread, setThread] = useState<Thread>();
  const [usage, setUsage] = useState<Usage>();
  const [runStates, setRunStates] = useState<Record<string, string>>({});
  /** Runs a limit stopped whose answer goes out by itself once it lifts. */
  const [alone, setAlone] = useState<Record<string, boolean>>({});
  const [computer, setComputer] = useState<ComputerStage>();
  const reload = useRef<(unavailableInput?: string) => Promise<void>>(async () => {});
  useEffect(() => {
    let socket: ApxSocket | undefined;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let refetch: ReturnType<typeof setTimeout> | undefined;
    let readyShown: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const changes = new Map<string, Message>();
    const changedRunStates = new Map<string, string>();
    const incomplete = new Map<string, number>();
    const lastSeq = new Map<string, number>();
    const deleted = new Set<string>();
    let loadVersion = 0;
    let appliedVersion = 0;
    let stateVersion = 0;
    const load = async () => {
      // A new chat is not in the core until its first message: the socket only says whether the core is reachable.
      if (isNewChat(threadId)) return;
      const requestVersion = ++loadVersion;
      const requestStateVersion = stateVersion;
      try {
        const result = await client.call("threads.get", { thread: threadId });
        // An older answer arriving after a newer one is stale; one arriving first still shows.
        if (stopped || requestVersion < appliedVersion) return;
        appliedVersion = requestVersion;
        if (requestStateVersion === stateVersion) {
          setState(result.thread.state);
          setThread(result.thread);
        }
        setUsage(usageOf(result.runs));
        const states = Object.fromEntries(changedRunStates);
        for (const run of result.runs) if (run.ended_at || !changedRunStates.has(run.id)) states[run.id] = run.state;
        setRunStates(states);
        setAlone(Object.fromEntries(result.runs.filter(answersAlone).map((run) => [run.id, true])));
        setMessages((current) => {
          for (const message of result.messages) {
            const requiredVersion = incomplete.get(message.id);
            if (requiredVersion !== undefined && requestVersion >= requiredVersion) incomplete.delete(message.id);
          }
          let merged = [...result.messages, ...current.filter((message) => message.id.startsWith("local_"))];
          for (const message of changes.values()) merged = upsert(merged, message);
          const next = merged.filter((message) => !deleted.has(message.id)).sort((a, b) => a.seq - b.seq);
          remember(threadId, { messages: next.filter((m) => !m.id.startsWith("local_")), thread: result.thread });
          return next;
        });
        setError("");
      } catch (err) {
        if (stopped || requestVersion < appliedVersion) return;
        if (err instanceof ApxError && err.code === "unauthorized") {
          stopped = true;
          socket?.close();
          setOnline(false);
          onUnpair();
          return;
        }
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    reload.current = async (unavailableInput) => {
      // A streamed pending card must not override the authoritative settlement fetched after a conflict.
      if (unavailableInput)
        for (const [id, message] of changes)
          if (message.parts.some((part) => part.type === "input" && part.input_id === unavailableInput))
            changes.delete(id);
      await load();
    };
    const scheduleLoad = () => {
      if (!refetch)
        refetch = setTimeout(() => {
          refetch = undefined;
          void load();
        }, 300);
    };
    const connect = async (): Promise<void> => {
      try {
        const connected = await client.connect();
        if (stopped) {
          connected.close();
          return;
        }
        socket = connected;
        attempt = 0;
        lastSeq.clear();
        socket.onEvent((frame) => {
          if (stopped || frame.stream !== "core") return;
          const previous = lastSeq.get(frame.stream);
          lastSeq.set(frame.stream, frame.seq);
          if (previous !== undefined && frame.seq !== previous + 1) scheduleLoad();
          const event = frame.payload as CoreEvent;
          if (event.type === "thread.updated" && event.thread.id === threadId) {
            stateVersion++;
            setState(event.thread.state);
            setThread(event.thread);
          } else if (event.type === "run.updated" && event.run.thread_id === threadId) {
            changedRunStates.set(event.run.id, event.run.state);
            setRunStates((current) => ({ ...current, [event.run.id]: event.run.state }));
            if (answersAlone(event.run)) setAlone((current) => ({ ...current, [event.run.id]: true }));
            if (event.run.usage?.context) setUsage(event.run.usage);
          } else if (
            (event.type === "message.created" || event.type === "message.updated") &&
            event.message.thread_id === threadId
          ) {
            incomplete.delete(event.message.id);
            changes.set(event.message.id, event.message);
            setMessages((current) => upsert(current, event.message));
          } else if (event.type === "message.part" && event.thread_id === threadId) {
            setMessages((current) => {
              const message = current.find((item) => item.id === event.message_id);
              if (incomplete.has(event.message_id) || !message || event.index > message.parts.length) {
                // Only a full snapshot requested after the gap can make partial updates safe again.
                incomplete.set(event.message_id, loadVersion + 1);
                changes.delete(event.message_id);
                scheduleLoad();
                return current;
              }
              const parts = [...message.parts];
              parts[event.index] = event.part;
              const updated = { ...message, parts };
              changes.set(updated.id, updated);
              return upsert(current, updated);
            });
          } else if (event.type === "computer.progress" && event.thread_id === threadId) {
            if (readyShown) clearTimeout(readyShown);
            readyShown = undefined;
            // A computer that did not start says so in the chat; ready shows a moment, then the chat is clear again.
            setComputer(event.stage === "failed" ? undefined : event.stage);
            if (event.stage === "ready") readyShown = setTimeout(() => setComputer(undefined), READY_SHOWN_MS);
          } else if (event.type === "message.deleted" && event.thread_id === threadId) {
            for (const id of event.message_ids) {
              deleted.add(id);
              changes.delete(id);
              incomplete.delete(id);
            }
            setMessages((current) => current.filter((message) => !deleted.has(message.id)));
          }
        });
        // History can lag behind a healthy socket. Subscribe first so no events fall between snapshots.
        clearTimeout(fallback);
        setOnline(true);
        void load();
        await socket.closed;
      } catch (err) {
        if (stopped) return;
        if (err instanceof ApxError && err.code === "unauthorized") {
          onUnpair();
          return;
        }
        setError(err instanceof Error ? err.message : String(err));
      }
      if (!stopped) {
        setOnline(false);
        const waits = [1000, 2000, 5000, 10000];
        retry = setTimeout(() => void connect(), waits[Math.min(attempt++, waits.length - 1)]);
      }
    };
    const cached = seen.get(threadId);
    setMessages(cached?.messages ?? []);
    setThread(cached?.thread);
    if (cached?.thread) setState(cached.thread.state);
    setUsage(undefined);
    setRunStates({});
    setAlone({});
    setComputer(undefined);
    if (!cached?.thread) setState("idle");
    setError("");
    setOnline(false);
    // Keep history available even when a network blocks the socket handshake.
    const fallback = setTimeout(() => {
      if (!stopped) void load();
    }, 500);
    void connect();
    return () => {
      clearTimeout(fallback);
      stopped = true;
      socket?.close();
      if (retry) clearTimeout(retry);
      if (refetch) clearTimeout(refetch);
      if (readyShown) clearTimeout(readyShown);
    };
  }, [client, threadId, onUnpair, setMessages]);

  return {
    messages,
    setMessages,
    online,
    state,
    setState,
    error,
    setError,
    reload,
    thread,
    setThread,
    usage,
    runStates,
    alone,
    computer,
  };
}

/** Native counterpart of the web's live store: subscribe, load, fold events, recover missing parts. */
export function useThread(creds: Creds, threadId: string, onUnpair: () => void, refreshInputs?: () => Promise<void>) {
  const client = useMemo(() => new ApxClient({ url: creds.url, token: creds.token, client: APP_CLIENT }), [creds]);
  const sequence = useRef(0);
  const [stopping, setStopping] = useState(false);
  const stopPending = useRef(false);
  const {
    messages,
    setMessages,
    online,
    state,
    setState,
    error,
    setError,
    reload,
    thread,
    setThread,
    usage,
    runStates,
    alone,
    computer,
  } = useThreadFeed(client, threadId, onUnpair);
  const dispatching = useRef(new Set<string>());
  const [dispatches, setDispatches] = useState<string[]>([]);
  const projected = useMemo(() => {
    let seq = messages.at(-1)?.seq ?? 0;
    const moving = dispatches.flatMap((id) => {
      const m = messages.find((one) => one.id === id);
      return m?.waiting && isInMessageQueue(m)
        ? [{ ...m, seq: ++seq, waiting: { ...m.waiting, place: "chat" as const } }]
        : [];
    });
    const ids = new Set(moving.map((m) => m.id));
    return { messages: moving.length ? [...messages.filter((m) => !ids.has(m.id)), ...moving] : messages, ids };
  }, [dispatches, messages]);
  const send = useCallback(
    async (text: string, attachments: string[] = [], key = randomUUID(), about?: string) => {
      const local: Message = {
        id: `local_${randomUUID()}`,
        thread_id: threadId,
        seq: Date.now() + sequence.current++ / 1000,
        author: { kind: "user" },
        parts: [{ type: "text", text }],
        created_at: new Date().toISOString(),
        ...(isWorking(state) ? { waiting: { until: "turn", place: "chat" } as const } : {}),
      };
      setMessages((current) => upsert(current, local));
      try {
        // Asked again with the same key when the answer is lost, so a slow core never saves it twice.
        const result = await client.callOnce(
          "threads.send",
          {
            thread: threadId,
            text,
            mode: "send",
            ...(attachments.length ? { attachments } : {}),
            ...(about ? { about_task: about } : {}),
          },
          key,
        );
        setMessages((current) => {
          const without = current.filter((message) => message.id !== local.id);
          return without.some((m) => m.id === result.message.id) ? without : upsert(without, result.message, false);
        });
        setState((current) => (isWorking(current) ? current : "submitted"));
        setError("");
      } catch (err) {
        setMessages((current) => current.filter((message) => message.id !== local.id));
        setError(answerLost(err) ? t("sendLost") : err instanceof Error ? err.message : String(err));
        throw err;
      }
    },
    [client, state, threadId, setMessages, setState, setError],
  );
  const stop = useCallback(async () => {
    if (stopPending.current) return;
    stopPending.current = true;
    setStopping(true);
    try {
      await client.call("threads.cancel", { thread: threadId });
      await reload.current();
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      stopPending.current = false;
      setStopping(false);
    }
  }, [client, threadId, reload, setError]);
  const respond = useCallback(
    (input: string, answer: Answer) =>
      respondToInput(client, input, answer, async (unavailable) => {
        await reload.current(unavailable);
        await refreshInputs?.();
      }),
    [client, reload, refreshInputs],
  );
  const failed = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), [setError]);
  const dispatchQueued = useCallback(
    async (message: Message) => {
      if (dispatching.current.has(message.id)) return;
      dispatching.current.add(message.id);
      setDispatches([...dispatching.current]);
      try {
        const result = await client.call("runs.dispatch_queued", { message: message.id });
        setMessages((current) => settleQueued(current, result.message));
        setError("");
      } catch (err) {
        failed(err);
      } finally {
        dispatching.current.delete(message.id);
        setDispatches([...dispatching.current]);
      }
    },
    [client, setError, setMessages, failed],
  );
  /** The agent takes a waiting message at once: the step it is on stops, or it goes first in line. */
  const sendNow = useCallback(
    async (message: Message) => {
      try {
        await client.call("runs.send_now", { message: message.id });
        setError("");
      } catch (err) {
        failed(err);
      }
    },
    [client, setError, failed],
  );
  /** Takes a waiting message back before the agent reads it: out of its turn or the line, and out of the chat. */
  const unsend = useCallback(
    async (message: Message) => {
      try {
        await client.call("runs.unsend", { message: message.id });
        setMessages((current) => current.filter((one) => one.id !== message.id));
        setError("");
      } catch (err) {
        failed(err);
      }
    },
    [client, setMessages, setError, failed],
  );
  /** New words for a message in line, before its turn starts; false when the core refused them. */
  const editQueued = useCallback(
    async (message: Message, text: string) => {
      const run = message.waiting?.run;
      if (!run) return false;
      try {
        const result = await client.call("runs.update_queued", { run, text });
        setMessages((current) => settleQueued(current, result.message));
        setError("");
        return true;
      } catch (err) {
        failed(err);
        return false;
      }
    },
    [client, setMessages, setError, failed],
  );
  /** Moves a message in line a place up (-1) or down (+1). */
  const moveQueued = useCallback(
    async (line: Message[], message: Message, by: -1 | 1) => {
      const runs = movedRuns(line, message.id, by);
      if (!runs?.length) return;
      try {
        const result = await client.call("runs.reorder", { thread: threadId, runs });
        setMessages((current) => result.messages.reduce(settleQueued, current));
        setError("");
      } catch (err) {
        failed(err);
      }
    },
    [client, threadId, setMessages, setError, failed],
  );
  const waiting = useMemo(
    () => ({ sendNow, dispatchQueued, dispatching: projected.ids, unsend, editQueued, moveQueued }),
    [sendNow, dispatchQueued, projected.ids, unsend, editQueued, moveQueued],
  );
  /** The chat's own model; null goes back to the agent's. */
  const setModel = useCallback(
    async (choice: ModelChoice | null) => {
      const result = await client.call("threads.model", { thread: threadId, model_choice: choice });
      setThread((current) => (current ? { ...current, model_choice: result.model_choice } : current));
    },
    [client, threadId, setThread],
  );
  return {
    messages: projected.messages,
    online,
    state,
    error,
    send,
    respond,
    stop,
    stopping,
    thread,
    usage,
    runStates,
    alone,
    setModel,
    client,
    computer,
    waiting,
  };
}
