import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import type { ErrandPlace } from "../../../../packages/protocol/src/car.ts";
import { APP_CLIENT } from "../appInfo";
import { newChatThread, parseNewChat } from "../chat/newChat";
import type { Creds } from "../creds";
import { textOrder } from "../format";
import { t } from "../i18n";
import { showLiveNotice } from "../notifications";
import {
  type Answer,
  ApxClient,
  type ApxSocket,
  type CoreEvent,
  type Message,
  type NoticePrefs,
  type RoutineRun,
  type Schedule,
  type SharedFile,
  type SharedKind,
  type TaskEvent,
  type TaskStage,
  type TaskWaiting,
} from "../protocol";
import { taskComments } from "../tasks/comments";
import { DEFAULT_COLUMNS, type StartChoice, type TaskColumn, type TaskPatch } from "../tasks/fields";
import { readVoice } from "../wakeWords";
import { continueSession } from "./continueSession";
import { keepSame, RELOADS } from "./keepSame";
import { reloadGate } from "./reloadGate";
import { respondToInput } from "./respondToInput";
import { takeToChat } from "./taskChat";
import { useSecondaryWorkspace } from "./useSecondaryWorkspace";

export type Agent = {
  id: string;
  name: string;
  description?: string;
  blob?: string;
  kind?: "secretary" | "agent";
  role?: string;
  project_id?: string;
  model_choice?: { model?: string; router: boolean };
  /** Only one that became a hat: how it is drawn. */
  look?: { shape: string };
  /** That hat can be put on; without it, only the chats already wearing it show it. */
  is_hat?: boolean;
  /** What it is called as a hat; `name` stays its own. */
  hat_name?: string;
  slug?: string;
};
export type Project = {
  id: string;
  name: string;
  description?: string;
  blob?: string;
  path?: string;
  registered?: boolean;
  /** Its agents could not be moved to their new folder yet. */
  legacy_folder?: true;
  /** The one agent it works with, when its others are hats (DECISIONS.md#d-322). */
  hats?: string;
};
export type Thread = {
  id: string;
  kind: string;
  title: string;
  agent_ids: string[];
  project_id?: string;
  parent_id?: string;
  /** The task an agent works in this chat. */
  task_id?: string;
  routine_id?: string;
  archived?: boolean;
  pinned?: boolean;
  engine?: string;
  /** The hat its agent has on here: one of `Workspace.former`. */
  hat?: string;
  /** Someone besides the owner speaks here: its agent puts on no hat. */
  no_hats?: boolean;
  /** Whether the owner may write here: the core decides (DECISIONS.md#d-311). */
  owner_writes?: boolean;
  /** A delegated session the owner made theirs: the session it goes on in (DECISIONS.md#d-322). */
  moved_to?: string;
  /** The owner's session made from a delegated one: where it came from. */
  promoted_from?: string;
  /** The task the owner went on with in this chat (DECISIONS.md#d-331). */
  from_task?: string;
  /** The task it is about: the owner's chat with their super-agent, read from the task. */
  about_task?: string;
  /** One of several chats a task was worked in, named after its stages (DECISIONS.md#d-334). */
  stage?: boolean;
  /** Kept to read: who answered here is a hat now (DECISIONS.md#d-322). */
  former?: boolean;
  /** That earlier chat, in the one that goes on from it. */
  follows?: string;
  call?: { mode: "call" | "quick"; device?: string };
  /** A contact's chat on a channel: the channel instance and the person on the other side. */
  /** `post`: everyone's comments on one of the owner's posts. */
  channel?: { id: string; conversation: string; person_id?: string; post?: { kind: string } };
  /** A chat a Flow's step opened. */
  flow?: { id: string; step?: string };
  state: string;
  preview: string;
  /** The last line is how a turn ended: said in the app's language (chatSelectors `said`). */
  preview_notice?: { code: string; vars?: Record<string, string | number> };
  unread: number;
  created_at?: string;
  updated_at: string;
};
export type DeletedTask = { id: string; title: string; project_id?: string; deleted_at: string };
/** The tokens a task's turns took with one model. */
export type TaskUsage = { model: string; runs: number; input: number; output: number };
export type Task = {
  id: string;
  title: string;
  description?: string;
  /** Where the work must arrive: the result the owner will check. */
  goal?: string;
  /** What the owner said that asked for the task or changed it, word for word, and which agent passed it on. */
  asked?: Array<{ text: string; at: string; by: string; message_id?: string; thread_id?: string }>;
  /** The working agent's plan, as a Markdown checklist. */
  plan?: string;
  status: string;
  state: string;
  kind: "task" | "commitment" | "errand";
  /** An errand: where it can be done. */
  place?: ErrandPlace;
  priority: string;
  assignee?: string;
  project_id?: string;
  thread_id: string;
  due_at?: string;
  awaits_owner: boolean;
  /** Who checks it in review: an agent's id; none, the owner. */
  reviewer?: string;
  /** An agent proposed it: nothing starts until the owner accepts it. */
  proposed?: boolean;
  /** A commitment: the person on the other side, and how it ended once closed. */
  person_name?: string;
  person_id?: string;
  /** Who owes it: the owner promised it (or was asked for it), or the person did. */
  owed_by?: "owner" | "person";
  outcome?: "kept" | "missed" | "dropped" | "expired";
  renegotiated?: number;
  activity_at: string;
  created_at?: string;
  updated_at?: string;
  /** Which of the owner's lists it is in and where it stands, as the core works them out; one from before has none. */
  list?: "tasks" | "ideas" | "errands" | "commitments";
  view?: "waiting" | "working" | "queued" | "scheduled" | "paused" | "closed";
  /** How many chats its agents worked it in. */
  chats?: number;
  /** Where it stands, in its agent's words, and what it is about. */
  summary?: string;
  icon?: string;
  paused_at?: string;
  start_at?: string;
  active_until?: string;
  look_at?: string;
  remind_at?: string;
  proposed_by?: string;
  /** What accepting a proposal does: keep it as an idea, or start its work. */
  proposal_intent?: "capture" | "work";
};
/** A new task as the owner fills it in. */
export type NewTask = Omit<TaskPatch, "awaits_owner" | "project" | "assignee" | "due_at" | "place"> & {
  title: string;
  place?: ErrandPlace;
  project?: string;
  assignee?: string;
  due_at?: string;
};
export type Notice = {
  id: string;
  /** "run": a chat or session ended (or failed) while unread; kinds a newer core adds read as plain notices. */
  kind: "input" | "task" | "due" | "routine" | "channel" | "agent" | "run" | (string & {});
  level: string;
  title: string;
  body: string;
  thread_id?: string;
  ref?: string;
  created_at: string;
  read_at?: string;
};
export type PendingInput = {
  id: string;
  run_id: string;
  thread_id: string;
  agent_id: string;
  kind: "confirm" | "question";
  prompt: string;
  detail?: string;
  /** A deletion card: what goes, the agent's reason and the command, apart. */
  deletion?: { items: string[]; reason?: string; command: string };
  options?: string[];
  /** How long an approval may last, when the core offers more than once. */
  approval_scopes?: Array<"once" | "session" | "always" | "tab" | "turn">;
  tool?: string;
  artifact_draft?: string;
  state: string;
};
export type Routine = {
  id: string;
  name: string;
  enabled: boolean;
  agent_id: string;
  project_id?: string;
  schedule: Schedule;
  action: string;
  prompt: string;
  pre_command?: string;
  post_command?: string;
  call_model: string;
  anchor: boolean;
  next_run_at?: string;
  last_run_at?: string;
  last?: { run_id: string; thread_id: string; state: string; started_at: string; delivered?: boolean };
};
/** A channel (Telegram bot, WhatsApp line…) as the phone lists it. */
export type Channel = {
  id: string;
  type: string;
  label: string;
  enabled: boolean;
  agent_id: string;
  /** False: what it takes to publish a reply to a comment is missing. */
  publishes?: boolean;
};
/** Someone APX talks to on a channel; `addresses` say which channels know them. */
export type Person = { id: string; name: string; role: string; addresses: Array<{ channel: string }> };
/** Someone who wrote on a channel and waits to be let in; the name is the one they gave, the address is where from. */
export type Pairing = { code: string; channel: string; external_id: string; name: string; text?: string };
/** One running or finished piece of work, as jobs.list gives it. */
export type Job = {
  id: string;
  kind: "agent" | "terminal";
  title: string;
  state: string;
  thread_id: string;
  parent_thread_id?: string;
  agent_id?: string;
  /** What it is doing right now ("Opened github.com"). */
  activity?: string;
  started_at: string;
  ended_at?: string;
};
/** A note the office remembers: for everyone (global), one project, or one agent. */
export type Memory = {
  id: string;
  scope: "global" | "project" | "agent";
  project_id?: string;
  agent_id?: string;
  text: string;
  source: "owner" | "agent";
  author_agent?: string;
  updated_at: string;
};
export type MemoryQuery = { query?: string; scope?: Memory["scope"]; project?: string; limit?: number };
export type Health = {
  version: string;
  code_sha: string;
  started_at: string;
  uptime_s: number;
  rss_mb?: number;
  subsystems: Record<string, { status: "ok" | "degraded" | "down" | "off"; detail?: string }>;
};
export type FileEntry = { name: string; path: string; kind: "dir" | "file"; bytes?: number };
export type Engine = { id: string; label: string; installed: boolean; logged_in: boolean; detail?: string };
export type NativeSession = { id: string; title: string; cwd: string; updated_at: string; app?: string };
/** Who is signed in: only what the phone shows of them. */
export type Account = { name: string; photo: string; handle: string };
export type Workspace = {
  threads: Thread[];
  projects: Project[];
  agents: Agent[];
  /** Agents no longer on a team, among them each project's hats. */
  former: Agent[];
  tasks: Task[];
  /** The board's columns, as tasks.list gives them. */
  columns: TaskColumn[];
  notices: Notice[];
  unread: number;
  inputs: PendingInput[];
  routines: Routine[];
  engines: Engine[];
  sessions: Record<string, NativeSession[]>;
  jobs: { running: Job[] };
  channels: Channel[];
  persons: Person[];
  pairings: Pairing[];
  /** How many notes the office remembers (memory.settings), when known. */
  memories?: number;
  /** The owner's name as set in APX ("" until loaded or when unset). */
  owner: string;
  /** The account signed in on the computer (account.get); none while signed out or with a core that has no accounts. */
  account?: Account | undefined;
  /** The disk holding APX: `low` while free space is under the core's threshold (storage.status). */
  disk?: { free_bytes: number; low: boolean };
};

/** Between two reloads of the whole workspace; live events keep the lists current in between. */
const RELOAD_GAP_MS = 3000;
const away = () => AppState.currentState === "background";

export const emptyWorkspace: Workspace = {
  threads: [],
  projects: [],
  agents: [],
  former: [],
  tasks: [],
  columns: DEFAULT_COLUMNS,
  notices: [],
  unread: 0,
  inputs: [],
  routines: [],
  engines: [],
  sessions: {},
  jobs: { running: [] },
  channels: [],
  persons: [],
  pairings: [],
  owner: "",
};

async function rpc<T>(client: ApxClient, method: string, params: Record<string, unknown> = {}): Promise<T> {
  return (await client.call(method as never, params as never)) as T;
}

const sessionTitle = (engineId: string) =>
  engineId === "claude" ? "Claude Code" : engineId === "codex" ? "Codex" : engineId;

export function useWorkspace(creds: Creds) {
  const [client] = useState(() => new ApxClient({ url: creds.url, token: creds.token, client: APP_CLIENT }));
  const [data, setData] = useState(emptyWorkspace);
  const [loading, setLoading] = useState(true);
  /** The core said which chats there are at least once: only then an empty list means there are none. */
  const [answered, setAnswered] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState("");
  /** Pages that follow a core event of their own (car mode's trip). */
  const listeners = useRef(new Set<(event: CoreEvent) => void>());
  const listen = useCallback((cb: (event: CoreEvent) => void) => {
    listeners.current.add(cb);
    return () => void listeners.current.delete(cb);
  }, []);
  const call = useCallback(
    (method: string, params: Record<string, unknown>) => rpc<unknown>(client, method, params),
    [client],
  );

  const loadPrimary = useCallback(async () => {
    try {
      const r = await rpc<{ threads: Thread[] }>(client, "threads.list", {
        include_subthreads: true,
        include_archived: true,
      });
      setData((d) => keepSame(d, { ...d, threads: r.threads ?? [] }));
      setAnswered(true);
      setOnline(true);
      setError("");
      setLoading(false);
    } catch (e) {
      setOnline(false);
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  }, [client]);

  const { load: loadSecondary, loadEnded: loadEndedTasks } = useSecondaryWorkspace(client, setData);

  const gate = useMemo(
    () =>
      reloadGate(async () => {
        await loadPrimary();
        await loadSecondary();
      }, RELOAD_GAP_MS),
    [loadPrimary, loadSecondary],
  );
  const refresh = gate.now;

  useEffect(() => {
    gate.start();
    // Away from the screen the lists wait: coming back reloads them once.
    const timer = setInterval(() => {
      if (!away()) gate.later();
    }, 30_000);
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") void gate.now();
    });
    return () => {
      clearInterval(timer);
      app.remove();
      gate.stop();
    };
  }, [gate]);

  useEffect(() => {
    let socket: ApxSocket | undefined;
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    // Subscribe before loading, but keep HTTP usable on a slow handshake.
    const fallback = setTimeout(() => void refresh().catch(() => undefined), 500);
    let attempt = 0;
    const connect = async (): Promise<void> => {
      try {
        const connected = await client.connect();
        if (stopped) {
          connected.close();
          return;
        }
        socket = connected;
        attempt = 0;
        setOnline(true);
        socket.onEvent((frame) => {
          if (stopped || frame.stream !== "core") return;
          const event = frame.payload as CoreEvent;
          for (const listener of listeners.current) listener(event);
          if (event.type === "storage.changed") {
            void rpc<Workspace["disk"]>(client, "storage.status", {})
              .then((disk) => setData((current) => ({ ...current, disk })))
              .catch(() => {});
          }
          if (event.type === "notification.updated") {
            void showLiveNotice(event.notification, creds.device).catch((error) => setError(String(error)));
          }
          if (event.type === "thread.updated") {
            setData((current) => ({
              ...current,
              threads: [...current.threads.filter((thread) => thread.id !== event.thread.id), event.thread],
            }));
          } else if (event.type === "thread.deleted") {
            const deleted = new Set([event.thread_id, ...event.children]);
            setData((current) => ({
              ...current,
              threads: current.threads.filter((thread) => !deleted.has(thread.id)),
            }));
          } else if (event.type === "message.created" || event.type === "message.updated") {
            const preview = event.message.parts
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join(" ");
            if (preview)
              setData((current) => ({
                ...current,
                threads: current.threads.map((thread) =>
                  thread.id === event.message.thread_id
                    ? { ...thread, preview, preview_notice: undefined, updated_at: event.message.created_at }
                    : thread,
                ),
              }));
          }
          // Only for what the lists show, one reload at a time; in the background the next return reloads.
          if (
            (RELOADS.has(event.type) ||
              (event.type === "message.updated" && event.message.parts.some((part) => part.type === "input"))) &&
            !away()
          )
            gate.later();
        });
        clearTimeout(fallback);
        void refresh().catch(() => undefined);
        await socket.closed;
        if (!stopped) setOnline(false);
      } catch {
        if (stopped) return;
        setOnline(false);
      }
      if (!stopped) {
        const delays = [1000, 2000, 5000, 10000];
        retryTimer = setTimeout(() => void connect(), delays[Math.min(attempt++, delays.length - 1)]);
      }
    };
    void connect();
    return () => {
      stopped = true;
      clearTimeout(fallback);
      socket?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [client, refresh, gate, creds.device]);

  const openThread = useCallback(
    async (threadId: string) => {
      try {
        await rpc(client, "threads.read", { thread: threadId });
      } catch {
        /* Read state can wait for the next sync. */
      }
      const read = await rpc<{ thread: Thread; messages: import("../protocol").Message[]; runs: unknown[] }>(
        client,
        "threads.get",
        { thread: threadId },
      );
      // An engine's chat: what was said since in its own program comes in as new messages.
      if (read.thread.engine) void rpc(client, "sessions.refresh", { thread: threadId }).catch(() => undefined);
      return read;
    },
    [client],
  );

  /** Marks chats read; the list drops their counts at once. */
  const readThreads = useCallback(
    async (ids: readonly string[]) => {
      const done = new Set(ids);
      setData((d) => ({
        ...d,
        threads: d.threads.map((thread) => (done.has(thread.id) ? { ...thread, unread: 0 } : thread)),
      }));
      await Promise.all(ids.map((id) => rpc(client, "threads.read", { thread: id })));
    },
    [client],
  );
  /** Renames, pins or archives a chat; the list follows at once. */
  const updateThread = useCallback(
    async (id: string, patch: { title?: string | null; pinned?: boolean; archived?: boolean }) => {
      const thread = await rpc<Thread>(client, "threads.update", { thread: id, ...patch });
      setData((d) => ({ ...d, threads: d.threads.map((item) => (item.id === id ? thread : item)) }));
    },
    [client],
  );
  /** Deletes a chat for good, with its sessions. */
  const deleteThread = useCallback(
    async (id: string) => {
      const { deleted } = await rpc<{ deleted: string[] }>(client, "threads.delete", { thread: id });
      const gone = new Set([id, ...deleted]);
      setData((d) => ({ ...d, threads: d.threads.filter((item) => !gone.has(item.id)) }));
    },
    [client],
  );

  const readNotice = useCallback(
    async (notice: Notice) => {
      await rpc(client, "notifications.read", { ids: [notice.id] }).catch(() => undefined);
      setData((d) => {
        const current = d.notices.find((item) => item.id === notice.id) ?? notice;
        return {
          ...d,
          unread: Math.max(0, d.unread - (current.read_at ? 0 : 1)),
          notices: d.notices.map((n) =>
            n.id === notice.id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n,
          ),
        };
      });
    },
    [client],
  );

  const respond = useCallback(
    (input: string, response: Answer) => respondToInput(client, input, response, loadSecondary),
    [client, loadSecondary],
  );

  /** A routine is saved whole: what the owner changed over what it had. */
  const saveRoutine = useCallback(
    async (routine: Routine, patch: Partial<Routine> = {}) => {
      const next = { ...routine, ...patch };
      const saved = await rpc<Routine>(client, "routines.set", {
        id: next.id,
        name: next.name,
        agent: next.agent_id,
        project: next.project_id,
        schedule: next.schedule,
        action: next.action,
        prompt: next.prompt,
        pre_command: next.pre_command ?? "",
        post_command: next.post_command ?? "",
        call_model: next.call_model,
        anchor: next.anchor,
        enabled: next.enabled,
      });
      setData((d) => ({ ...d, routines: d.routines.map((item) => (item.id === saved.id ? saved : item)) }));
      await loadSecondary();
    },
    [client, loadSecondary],
  );
  const toggleRoutine = useCallback(
    (routine: Routine, enabled: boolean) => saveRoutine(routine, { enabled }),
    [saveRoutine],
  );

  const runRoutine = useCallback(
    async (routineId: string) => {
      await rpc(client, "routines.run", { routine: routineId });
      await loadSecondary();
    },
    [client, loadSecondary],
  );

  const continueDelegation = useCallback(
    async (session: string) => {
      await continueSession(client, session);
      await loadSecondary();
    },
    [client, loadSecondary],
  );

  const routineRuns = useCallback(
    async (routineId: string, limit = 14) =>
      (await rpc<{ runs: RoutineRun[] }>(client, "routines.runs", { routine: routineId, limit })).runs,
    [client],
  );

  /** A task the core changed takes its place in the list at once; the next sync confirms it. */
  const putTask = useCallback((task: Task) => {
    setData((d) => ({ ...d, tasks: [task, ...d.tasks.filter((item) => item.id !== task.id)] }));
    return task;
  }, []);
  /**
   * Its history, its comments (read without marking them seen) and its work: the agents' chats it was worked in,
   * oldest first.
   */
  const taskDetail = useCallback(
    async (taskId: string) => {
      const result = await rpc<{
        task: Task;
        events: TaskEvent[];
        stages?: TaskStage[];
        waiting?: TaskWaiting[];
        sessions: Thread[];
        consults?: Thread[];
        primary_session?: Thread;
        talk?: Thread;
        contact_updates?: { at: string; summary: string; when?: string; details?: string }[];
        result?: { text: string; thread_id?: string; message_id?: string };
        usage?: TaskUsage[];
      }>(client, "tasks.get", { task: taskId });
      putTask(result.task);
      // Only the latest chats are loaded: the one about this task may be older.
      const talk = result.talk;
      if (talk) setData((d) => (d.threads.some((x) => x.id === talk.id) ? d : { ...d, threads: [...d.threads, talk] }));
      const conversation = await rpc<{ messages: Message[] }>(client, "threads.get", {
        thread: result.task.thread_id,
      }).catch(() => undefined);
      return {
        events: result.events,
        stages: result.stages ?? [],
        ...(result.waiting ? { waiting: result.waiting } : {}),
        primary_session: result.primary_session,
        contact_updates: result.contact_updates ?? [],
        result: result.result,
        comments: taskComments(conversation?.messages ?? []),
        // The teammates asked on it are part of its work too, in the order they happened.
        sessions: [...result.sessions, ...(result.consults ?? [])].sort((a, b) =>
          textOrder(a.updated_at, b.updated_at),
        ),
        usage: result.usage ?? [],
      };
    },
    [client, putTask],
  );
  /** Stops what runs on it and keeps it stopped, or lets it go on. */
  const pauseTask = useCallback(
    async (taskId: string, paused: boolean) =>
      putTask((await rpc<{ task: Task }>(client, "tasks.pause", { task: taskId, paused })).task),
    [client, putTask],
  );
  const taskToChat = useCallback((taskId: string) => takeToChat(client, taskId), [client]);
  /** Accepts a proposal as it was read, or turns an idea into a task. */
  const startTask = useCallback(
    async (task: Task, choice: StartChoice) =>
      putTask(
        await rpc<Task>(client, "tasks.update", {
          task: task.id,
          ...(task.proposed ? { proposed: false, proposal_updated_at: task.updated_at } : {}),
          // What a person asked stops being the owner's to do once an agent has it.
          ...(!task.proposed && task.kind === "commitment" ? { kind: "task", awaits_owner: false } : {}),
          ...choice,
        }),
      ),
    [client, putTask],
  );
  /** Deletes it: it stops and leaves every list; its chats go to the archive. */
  const deleteTask = useCallback(
    async (taskId: string) => {
      await rpc(client, "tasks.delete", { task: taskId });
      setData((d) => ({ ...d, tasks: d.tasks.filter((item) => item.id !== taskId) }));
    },
    [client],
  );
  /** What was deleted and can still come back, the latest first. */
  const deletedTasks = useCallback(
    async () => (await rpc<{ tasks: DeletedTask[] }>(client, "tasks.deleted", {})).tasks,
    [client],
  );
  /** Brings a deleted task back; it comes back stopped. */
  const restoreTask = useCallback(
    async (taskId: string) => putTask(await rpc<Task>(client, "tasks.restore", { task: taskId })),
    [client, putTask],
  );
  /** A new project in a folder of its own inside APX's, on the computer (the phone picks no folder). */
  const createProject = useCallback(
    async (p: { name: string; kind?: string; description?: string }) => {
      const { project } = await rpc<{ project: Project }>(client, "projects.create", p);
      setData((d) => ({ ...d, projects: [...d.projects.filter((item) => item.id !== project.id), project] }));
      return project;
    },
    [client],
  );
  const createTask = useCallback(
    async (task: NewTask) => putTask(await rpc<Task>(client, "tasks.create", task)),
    [client, putTask],
  );
  const updateTask = useCallback(
    async (taskId: string, patch: TaskPatch) =>
      putTask(await rpc<Task>(client, "tasks.update", { task: taskId, ...patch })),
    [client, putTask],
  );
  /** Done, dropped or open again; a commitment is settled instead: kept, missed or released. */
  const closeTask = useCallback(
    async (task: Task, state: "done" | "dropped" | "open" | "missed") => {
      if (task.kind === "commitment" && state !== "open") {
        const outcome = state === "done" ? "kept" : state;
        return putTask(await rpc<Task>(client, "tasks.settle", { task: task.id, outcome }));
      }
      return putTask(
        await rpc<Task>(client, "tasks.close", { task: task.id, state: state === "missed" ? "dropped" : state }),
      );
    },
    [client, putTask],
  );

  /** Removes only what APX rebuilds on its own (caches, old logs); never chats, memory or projects. */
  const freeSpace = useCallback(async () => {
    const freed = await rpc<{ freed_bytes: number }>(client, "storage.clear", {});
    const disk = await rpc<Workspace["disk"]>(client, "storage.status", {}).catch(() => undefined);
    setData((current) => ({ ...current, disk: disk ?? current.disk }));
    return freed.freed_bytes;
  }, [client]);
  const memories = useCallback(
    async (params: MemoryQuery) =>
      (await rpc<{ memories: Memory[] }>(client, "memory.list", { limit: 100, ...params })).memories,
    [client],
  );
  const addMemory = useCallback(
    async (text: string, project?: string) => {
      const memory = await rpc<Memory>(
        client,
        "memory.add",
        project ? { text, scope: "project", project } : { text, scope: "global" },
      );
      setData((d) => ({ ...d, memories: (d.memories ?? 0) + 1 }));
      return memory;
    },
    [client],
  );
  const removeMemory = useCallback(
    async (id: string) => {
      await rpc(client, "memory.remove", { id });
      setData((d) => ({ ...d, memories: Math.max(0, (d.memories ?? 1) - 1) }));
    },
    [client],
  );

  const fileTree = useCallback(
    async (project: string, dir: string) =>
      rpc<{ entries: FileEntry[]; truncated: boolean }>(client, "files.tree", { project, dir }),
    [client],
  );
  const readFile = useCallback(
    async (project: string, path: string) =>
      rpc<{ path: string; bytes: number; binary: boolean; truncated: boolean; text?: string }>(client, "files.read", {
        project,
        path,
      }),
    [client],
  );
  const fileMedia = useCallback(
    async (project: string, path: string) =>
      rpc<{ mime: string; data: string; bytes: number }>(client, "files.media", { project, path }),
    [client],
  );

  /** Files shared in chats, a page at a time (see media.shared). */
  const sharedFiles = useCallback(
    async (params: { kind?: SharedKind; query?: string; offset: number; limit: number }) =>
      rpc<{ items: SharedFile[]; more: boolean; counts: Record<SharedKind, number> }>(client, "media.shared", params),
    [client],
  );
  /** A video's first frame as base64 JPEG, when the core can make one. */
  const videoPoster = useCallback(
    async (media_id: string) => (await rpc<{ data?: string }>(client, "media.poster", { media_id })).data,
    [client],
  );

  /** What `apx status` tells about the core, plus how many devices are paired. */
  const serverInfo = useCallback(async () => {
    const [health, devices] = await Promise.all([
      rpc<Health>(client, "system.health", {}),
      rpc<{ devices: unknown[] }>(client, "devices.list", {}).catch(() => undefined),
    ]);
    return { health, devices: devices?.devices.length };
  }, [client]);

  const noticePrefs = useCallback(async () => rpc<NoticePrefs>(client, "notices.get", {}), [client]);
  /** Interruption settings are saved whole: the core fills anything left out with its default. */
  const setNoticePrefs = useCallback(
    async (prefs: NoticePrefs) => rpc<NoticePrefs>(client, "notices.set", prefs),
    [client],
  );

  /** APX's voice on the computer: the phrases that wake it by name, and whether calls can run. Never throws. */
  const voiceStatus = useCallback(
    async () =>
      Promise.allSettled([
        rpc<{ wake_words: string[]; greeting?: "ready" | "preparing" }>(client, "voice.status", {}),
        rpc<{ ready: boolean }>(client, "calls.status", {}),
      ]).then(([v, c]) => readVoice(v, c)),
    [client],
  );
  const setWakeWords = useCallback(
    async (words: string[]) => rpc<{ wake_words: string[] }>(client, "voice.set", { wake_words: words }),
    [client],
  );

  /** A new session to open: checked here, made in the core with its first message (see chat/newChat.ts). */
  const newSession = useCallback(
    (engineId: string, projectId: string): Thread => {
      const agent = data.agents.find((item) => item.kind === "secretary") ?? data.agents[0];
      if (!agent) throw new Error(t("noAgentForSession"));
      const project = data.projects.find((item) => item.id === projectId);
      if (!project?.path || project.registered === false) throw new Error(t("noLocalProjects"));
      return newChatThread({ agent: agent.id, project: projectId, engine: engineId }, sessionTitle(engineId));
    },
    [data.agents, data.projects],
  );

  const createSession = useCallback(
    async (engineId: string, projectId: string, agentId: string) => {
      const thread = await rpc<Thread>(client, "threads.create", {
        kind: "code",
        agent_id: agentId,
        project_id: projectId,
        engine: engineId,
        title: sessionTitle(engineId),
      });
      setData((d) => ({ ...d, threads: [thread, ...d.threads] }));
      return thread;
    },
    [client],
  );

  /** Reads an engine's own sessions on the computer: only when they are looked at, since some start their program. */
  const loadSessions = useCallback(
    async (engine: string) => {
      const found = await rpc<{ sessions: NativeSession[] }>(client, "sessions.native", { engine, limit: 100 }).catch(
        () => undefined,
      );
      if (found) setData((d) => ({ ...d, sessions: { ...d.sessions, [engine]: found.sessions } }));
    },
    [client],
  );

  const resumeSession = useCallback(
    async (engine: string, id: string) => {
      const thread = await rpc<Thread>(client, "sessions.resume", { engine, id });
      setData((d) => ({ ...d, threads: [thread, ...d.threads.filter((item) => item.id !== thread.id)] }));
      return thread;
    },
    [client],
  );

  const createChat = useCallback(
    async (agentId: string, projectId?: string, taskId?: string) => {
      const thread = await rpc<Thread>(client, "threads.create", {
        kind: "loose",
        agent_id: agentId,
        ...(projectId ? { project_id: projectId } : {}),
        ...(taskId ? { about_task: taskId } : {}),
      });
      setData((d) => ({ ...d, threads: [thread, ...d.threads] }));
      return thread;
    },
    [client],
  );

  /** Makes a new chat or session the owner just wrote the first message in. */
  const makeChat = useCallback(
    async (base: Thread) => {
      const spec = parseNewChat(base.id);
      if (!spec) throw new Error(`not a new chat: ${base.id}`);
      return spec.engine && spec.project
        ? createSession(spec.engine, spec.project, spec.agent)
        : createChat(spec.agent, spec.project, spec.task);
    },
    [createSession, createChat],
  );

  return {
    data,
    loading,
    answered,
    online,
    error,
    client,
    call,
    listen,
    refresh,
    refreshInputs: loadSecondary,
    loadEndedTasks,
    openThread,
    readThreads,
    updateThread,
    deleteThread,
    readNotice,
    respond,
    toggleRoutine,
    saveRoutine,
    runRoutine,
    continueDelegation,
    routineRuns,
    taskDetail,
    createTask,
    createProject,
    updateTask,
    closeTask,
    pauseTask,
    taskToChat,
    startTask,
    deleteTask,
    deletedTasks,
    restoreTask,
    memories,
    freeSpace,
    addMemory,
    removeMemory,
    noticePrefs,
    setNoticePrefs,
    voiceStatus,
    setWakeWords,
    serverInfo,
    fileTree,
    readFile,
    fileMedia,
    sharedFiles,
    videoPoster,
    createChat,
    newSession,
    makeChat,
    loadSessions,
    resumeSession,
  };
}
