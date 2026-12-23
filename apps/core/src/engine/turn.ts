// One run, start to end: context in, harness loop, every tool call through one executor, an honest end state.

import path from "node:path";
import {
  type Autonomy,
  CHROME_VIA,
  COMPUTER_CAP,
  type HarnessId,
  type MethodName,
  type Params,
  type PromptPart,
  type Result,
  type Routine,
  type Thread,
} from "@apx/protocol";
import { readOrganization } from "../apc/org.ts";
import { ownerDriving, voiceWhileDriving } from "../car/driving.ts";
import type { AgentRecord } from "../domain/agents.ts";
import {
  AUDIENCE_CONSULT,
  consultStep,
  consultText,
  PUBLISH_CONSULT,
  requestedRoomConsult,
} from "../domain/audience-consult.ts";
import { isConsult } from "../domain/contact-consult.ts";
import type { InputRecord } from "../domain/inputs.ts";
import { memorySettings } from "../domain/memory-settings.ts";
import { ownerIdentity, ownerTimeZone } from "../domain/owner.ts";
import { panelMode } from "../domain/panel-mode.ts";
import { worksIn } from "../domain/projects.ts";
import { engineOf, harnessOf, isCliRef } from "../domain/refs.ts";
import { failureOf, resetLabel } from "../domain/run-failure.ts";
import { inChrome, type RunRecord, runsOnComputer } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { ownerWordsOf } from "../domain/task-asked.ts";
import { chatChoice } from "../domain/task-session.ts";
import { isSkip } from "../domain/text-signals.ts";
import { previewOf, type Worker, worksInFolder } from "../domain/threads.ts";
import { projectFocus } from "../domain/work-offers.ts";
import type { WorkflowAsk } from "../domain/workflow-plan.ts";
import { computerBriefing, HOME_COMPUTER } from "../environments/briefing.ts";
import { AGENT_WORKSPACE } from "../environments/worker.ts";
import { CallError, Canceled, DeadlineExceeded, errorMessage, Shutdown, Superseded } from "../errors.ts";
import type { Harnesses, TurnIO, TurnOutcome } from "../harness/index.ts";
import { systemNote } from "../harness/native.ts";
import type { Log } from "../log.ts";
import { candidates, hatChoice, modelSettings } from "../models/choice.ts";
import type { ChatItem, Usage } from "../providers/types.ts";
import { ProviderError } from "../providers/types.ts";
import { contextWindow, type WindowLookup } from "../providers/windows.ts";
import { saveLocalAttachment } from "../services/attachment-files.ts";
import { askedSkill } from "../skills/picker.ts";
import type { RuntimeHomes } from "../skills/runtimes.ts";
import { agentSkills, skillCatalog, skillsFor } from "../skills/skills.ts";
import { contactHolder, contactToolNames } from "../tools/contact.ts";
import { channelsOn } from "../tools/directory.ts";
import { checkFolderPolicy, folderPolicyVersion } from "../tools/folder-policy.ts";
import { harnessDir, readOnlyFolders, scratchDir, workDir } from "../tools/folders.ts";
import { chatPlanBlock } from "../tools/plan.ts";
import { modeOf } from "../tools/policy.ts";
import { waitingBlock } from "../tools/requests.ts";
import { hasUntrusted, untrusted } from "../tools/result.ts";
import type { ToolMeaning } from "../tools/tool-meaning.ts";
import { type Tool, toSpec } from "../tools/types.ts";
import { attachmentsBlock } from "./attachments.ts";
import { attentionLines, type GrantedService } from "./attention-tools.ts";
import {
  type Audience,
  audienceOf,
  contactPrompt,
  ownerInstruction,
  roomInput,
  roomPrompt,
  sealedWeb,
} from "./audience.ts";
import { consultationRecord, publicationInstruction } from "./audience-consult-record.ts";
import { changedBlocks } from "./block-deltas.ts";
import { gitChanges, gitSnapshot, turnChanges } from "./changes.ts";
import { memoryQuery, recallChats } from "./chat-recall.ts";
import {
  agentsMdOf,
  CHAT_CHANNELS,
  COMPUTER_WORKSPACE,
  flowBotPrompt,
  frameInput,
  type InputBlock,
  joinInput,
  orgText,
  type ProjectBrief,
  releaseBlock,
  rosterBlock,
  type Sections,
  sectionLines,
  systemParts,
  systemPrompt,
  teamPlace,
  turnBlocks,
  workerPrompt,
  workspaceBlock,
} from "./context.ts";
import { type Caller, type DelegateTo, resultCard } from "./delegation.ts";
import type { AuxJudge } from "./deletion-judge.ts";
import { directPrompt } from "./direct-session.ts";
import { discoveryReplyContext } from "./discovery-reply.ts";
import { type Display, openDisplay } from "./display.ts";
import { createExecutor, type Executor } from "./executor.ts";
import { flowEditorBlock } from "./flow-editor.ts";
import { briefIn, followsBrief } from "./former-chats.ts";
import { HAT_OFF, hatCatalog, hatLine, hatOn, hatsFor, hatText, noHatsHere, ownWords } from "./hats.ts";
import { chatHistoryBudget, project, visibleHistory } from "./history.ts";
import type { Hooks } from "./hooks.ts";
import { type Inputs, movesChatOn, retiredBlock } from "./inputs.ts";
import type { Jobs } from "./jobs.ts";
import { lastTalk, unasked } from "./last-talk.ts";
import type { MemoryIndex } from "./memory-index.ts";
import { snapshotOf, visibleMemoryRuns, windowRuns } from "./memory-projection.ts";
import { ratingNote, sentMeanwhile } from "./nudges.ts";
import { aboutTaskBlock, taskBlock } from "./office.ts";
import { ownerOnly, ownerText } from "./owner-only.ts";
import type { Permissions } from "./permissions.ts";
import { POST_AFTER_DEADLINE_MS, routinePipeline, routineWithCommands, stepsFor } from "./pipeline.ts";
import { type ProfileRoot, profileBlock } from "./profiles.ts";
import { projectFocusBlock } from "./project-focus.ts";
import { LIMIT_RESUME_NOTE } from "./provider-limit.ts";
import { memoryText, recallFor } from "./recall.ts";
import { keepContext } from "./received.ts";
import { closeTurnLog, RESUME_NOTE } from "./recovery.ts";
import { askedPick, type SkillPicker } from "./skill-pick.ts";
import { markContinuedPart } from "./task-continue.ts";
import { promotedBrief, seedIn } from "./task-handoff.ts";
import { channelKindOf, reactionsOff, turnTools } from "./turn-tools.ts";
import { workStateBlock } from "./work-state.ts";

/** How the owner's words written while a turn works reach its model. */
export const OWNER_ADDS = "[The owner adds, while you work]";

export type TurnDeps = {
  contextWindow?: WindowLookup | undefined;
  vm?: import("../environments/computer.ts").Computer | undefined;
  store: Store;
  harnesses: Harnesses;
  tools: Tool[];
  log: Log;
  inputs: Inputs;
  jobs: Jobs;
  /** APX's home: the owner's skills live under it. */
  home: string;
  /** The other agent apps whose skills agents may load too. */
  skillApps?: RuntimeHomes | undefined;
  apxPort: () => number;
  /** Notes by words and by meaning. */
  memory: MemoryIndex;
  /** Skills picked by meaning for this message. */
  skills?: SkillPicker | undefined;
  /** Whether this model runs on this computer, where a short prompt is worth finding the tools on demand. */
  compactLocal?: ((ref: string) => boolean) | undefined;
  /** tool_search's ranking by meaning. */
  toolMeaning?: ToolMeaning | undefined;
  /** Where profiles are found: the running one adds its block to the super-agent's system prompt. */
  profileRoots?: readonly ProfileRoot[] | undefined;
  /** This core's version and commit: agents can tell the owner which APX they run on. */
  build?: { version: string; code_sha: string } | undefined;
  hooks?: Hooks | undefined;
  mcpTools?: ((thread: Thread) => Promise<Tool[]>) | undefined;
  /** The MCP servers a thread may reach, by name, without starting them. */
  mcpServers?: ((thread: Thread) => string[]) | undefined;
  /** A service's tool the owner allowed with other people, while it still is the one they allowed. */
  grantedService?: GrantedService | undefined;
  /** Whether a connected node lends a capability: tools that need one are offered only then. */
  hasCap?: ((cap: string) => boolean) | undefined;
  /** Whether a desktop app is linked as a node (lending its browser), whatever else it lends. */
  desktopLinked?: (() => boolean) | undefined;
  /** Owner text and results steered into this turn since the last call, ready to read. */
  takeSteered(): string[];
  /** Aborts when the owner asks the turn to take their words now: only the step in progress stops. */
  stepSignal?: (() => AbortSignal) | undefined;
  /** The engine showed a sign of life: an outside engine's idle deadline starts over. */
  alive?: (() => void) | undefined;
  /** The turn waits on work in progress (a command running): its idle deadline holds until the returned call. */
  busy?: (() => () => void) | undefined;
  /** A protocol method through the router, as the agent of `as.run`. */
  call: ToolCall;
  /** The auxiliary model's one-shot answer: whether a deletion in Auto runs without a card (DECISIONS.md#d-281). */
  judge?: AuxJudge | undefined;
  /** How the agent acts and how far its files reach: every permission question goes here. */
  permissions: Permissions;
  delegate(caller: Caller, to: DelegateTo, task: string, waitMs: number, signal?: AbortSignal): Promise<string>;
  /** Starts a workflow (or resumes one) from this turn and waits up to `waitMs` for its result (DECISIONS.md#d-273). */
  workflow?(caller: Caller, w: WorkflowAsk, waitMs: number, signal?: AbortSignal): Promise<string>;
};

export type ToolCall = <M extends MethodName>(
  method: M,
  params: Params<M>,
  /** `owner`: the call acts for the owner, who just approved this very tool call (see ToolContext.callAsOwner). */
  as: { run: RunRecord; callId: string; owner?: boolean },
) => Promise<Result<M>>;

export type Turn = {
  agent: AgentRecord;
  thread: Thread;
  input: NonNullable<RunRecord["input"]>;
  audience: Audience;
  /** A sealed turn (a room, a contact's chat) its channel lets search the web and read public pages. */
  web: boolean;
  /** In a worker's session: the instructions its caller wrote (the agent is the caller itself). */
  worker?: Worker | undefined;
  /** This agent's cards in the chat that were still open from earlier turns, withdrawn as this one starts. */
  retired?: InputRecord[] | undefined;
};
/** What runs a turn: our loop with its chain of model APIs, or a CLI in its own session with one model. */
type Engine = { harness: HarnessId; refs: string[] };

export async function runTurn(deps: TurnDeps, start: RunRecord, signal: AbortSignal): Promise<RunRecord> {
  const { store } = deps;
  const thread = store.threads.get(start.thread_id);
  const agent = store.agents.get(start.agent_id);
  if (!thread || !agent || !start.input)
    return store.runs.setState(start, "failed", !start.input ? "run has no input" : "thread or agent is gone");
  const captureProject = () => store.runs.captureProject(start.id, thread.project_id ?? agent.project_id);
  /** A coded refusal says itself in the owner's language; an unexpected one shows its reason under the notice. */
  const preflightFailure = (
    error: string,
    code?: "computer.notOwners" | "computer.notAllowed" | "computer.manual",
    extra: Record<string, string | number> = {},
  ) =>
    store.tx(() => {
      captureProject();
      store.messages.add({
        thread_id: thread.id,
        author: { kind: "agent", id: agent.id },
        run_id: start.id,
        parts: [
          code
            ? {
                type: "notice",
                level: "error",
                code,
                text: error,
                vars: {
                  agent: agent.name,
                  ...(code === "computer.notAllowed" ? { link: "apx:computer" } : {}),
                  ...extra,
                },
              }
            : {
                type: "notice",
                level: "error",
                code: "computer.unavailable",
                text: "Computer unavailable. Why is below.",
                detail: error,
              },
        ],
      });
      store.threads.patch(thread.id, { state: "failed" });
      return store.runs.setState(start, "failed", error);
    });
  const audience = audienceOf(store, thread);
  if (store.settings.read("computer_chats").includes(thread.id) && !deps.vm)
    return preflightFailure("the assigned VM backend is unavailable; host fallback is forbidden");
  if (deps.vm?.hasThread(thread.id)) {
    if (thread.engine) return preflightFailure("a computer chat runs only on APX's own harness");
    if (!runsOnComputer(start.input.origin))
      return preflightFailure(
        `${agent.name} works on the computer in this chat: a message from a contact, a widget or another app does not run there`,
        "computer.notOwners",
      );
    // A stopped computer is the agent's to start; a chat whose agent may not use it never runs on the host instead.
    if (!deps.vm.permitted(agent.id, thread.id))
      return preflightFailure(
        `${agent.name} may not use the computer; the owner allows it in the agent's settings`,
        "computer.notAllowed",
      );
    // Its own screen for this run while the computer runs: refused when another chat holds it or every screen is held.
    try {
      await deps.vm.claim(agent.id, thread.id, start.id, signal);
    } catch (error) {
      const detail = error instanceof CallError ? (error.shape.detail as { reason?: unknown; screen?: unknown }) : {};
      // The owner holds its screen: the notice hands it back in one click.
      if (detail?.reason === "manual" && typeof detail.screen === "number")
        return preflightFailure(errorMessage(error), "computer.manual", { screen: detail.screen });
      return preflightFailure(error instanceof Error ? error.message : String(error));
    }
  }
  // Someone moved the chat on: what this agent still asked from earlier turns stops asking, and this turn is told.
  const retired =
    start.input.resume_of || !movesChatOn(start.input.origin) || contactSpoke(audience, start.input.origin)
      ? []
      : deps.inputs.retireEarlier(thread.id, agent.id, start.id);
  const turn: Turn = {
    agent,
    thread,
    input: start.input,
    audience,
    web: sealedWeb(store, audience, start.input.origin),
    worker: store.threads.context(thread.id).worker,
    ...(retired.length ? { retired } : {}),
  };

  // The folder as the turn finds it, so its card shows what this turn changed, not what was already uncommitted.
  const before = worksInFolder(thread) && thread.cwd ? gitSnapshot(thread.cwd) : undefined;
  // The answer to words from APX's panel in Chrome carries the same mark as they do.
  const chrome = inChrome(
    start.input.origin,
    (id) => store.runs.get(store.inputs.get(id)?.run_id ?? "")?.input?.origin,
  );
  // The turn starts in one commit (DECISIONS.md#d-251).
  const started = store.tx(() => {
    captureProject();
    const working = store.runs.setState(start, "working");
    markContinuedPart(store, working);
    store.threads.patch(thread.id, { state: "working" });
    const shown = openDisplay(
      store,
      store.messages.add({
        thread_id: thread.id,
        author: { kind: "agent", id: agent.id },
        parts: [],
        run_id: working.id,
        ...(chrome ? { via: CHROME_VIA } : {}),
      }),
    );
    // Delegated results arriving later: their reports show above what the caller makes of them.
    const o = turn.input.origin;
    const answered =
      o.kind === "delegation_result"
        ? [o.run_id]
        : o.kind === "delegation_results"
          ? o.results.map((r) => r.run_id)
          : [];
    for (const report of answered.flatMap((id) => resultCard(store, id) ?? []))
      shown.upsert((p) => p.type === "subthread" && p.thread_id === report.thread_id, report);
    const line = hatLine(store, thread, agent);
    if (line) shown.upsert(() => false, line);
    return { run: store.runs.patch(working, { message_id: shown.message.id }), display: shown };
  });
  let run = started.run;
  const display = started.display;
  // A routine with commands of its own: the pre-command first; its result may say the model is not needed.
  const routine = routineWithCommands(store, run);
  const pipe = routine && routinePipeline({ store, home: deps.home, routine, run, display });
  // The post-command runs whatever the outcome, except when the owner canceled or the core is stopping; after a
  // missed deadline it gets a short limit. It never changes the run's state.
  const end = async (done: RunRecord, skipped = false) => {
    const why = signal.reason;
    if (!pipe || why instanceof Canceled || why instanceof Shutdown) return done;
    try {
      await pipe.after(done, skipped, why instanceof DeadlineExceeded ? POST_AFTER_DEADLINE_MS : undefined);
    } catch (err) {
      deps.log.warn({ run: done.id, err: errorMessage(err, 200) }, "post-command failed");
    }
    return done;
  };

  // Anything failing while the turn is prepared (a plugin, an MCP server) still ends the run with a state.
  let prepared: Awaited<ReturnType<typeof buildContext>> & Awaited<ReturnType<typeof turnTools>>;
  try {
    if (pipe) {
      const pre = await pipe.before(signal);
      signal.throwIfAborted();
      if (!pre.call)
        return end(
          pre.message !== undefined
            ? sendAsIs(store, { run, thread, display, text: pre.message })
            : skipModel(store, { run, thread, display, action: routine?.action }),
          true,
        );
      turn.input = { ...turn.input, text: pre.prompt(turn.input.text) };
    }
    const tooling = await turnTools(deps, turn, run);
    prepared = { ...(await buildContext(deps, turn, run, modeOf(tooling.policy.agent))), ...tooling };
  } catch (err) {
    return end(failRun(deps, { run, turn, display, signal, err }));
  }
  const { history, input, skills, picked, inView, policy, tools, mcpLate } = prepared;
  // The plan tool an engine session's own checklist goes through, not offered to its model (direct-session.ts).
  const mirror = "mirror" in prepared ? prepared.mirror : undefined;
  if (picked) display.upsert((p) => p.type === "skills", picked.part);
  let harness: HarnessId = "native";
  const startedUntrusted = [...history, input].some((m) => hasUntrusted(String(m.content ?? "")));
  const exec = createExecutor({
    store,
    inputs: deps.inputs,
    tools: mirror ? [...tools, mirror] : tools,
    late: mcpLate,
    agent: policy.agent,
    thread,
    run: () => run,
    display,
    signal,
    untrusted: startedUntrusted,
    onlyOwner: "onlyOwner" in prepared && prepared.onlyOwner,
    inView,
    external: () => harness !== "native",
    call: deps.call,
    jobs: deps.jobs,
    busy: deps.busy,
    apxPort: deps.apxPort,
    workDir: harnessDir(store, deps.home, thread),
    scratchDir: scratchDir(store, deps.home, thread),
    judge: deps.judge,
    permissions: deps.permissions,
    // Harnesses and delegations see the agent as it acts here (its project's and callers' mode), never its bare record.
    delegate: (to, task, waitMs, signal) =>
      deps.delegate({ run, agent: policy.agent, display }, to, task, waitMs, signal),
    ...(deps.workflow
      ? {
          workflow: (w: WorkflowAsk, waitMs: number, signal?: AbortSignal) =>
            deps.workflow?.({ run, agent: policy.agent, display }, w, waitMs, signal) ?? Promise.resolve(""),
        }
      : {}),
  });
  const sealedConsultDraft = tools.some((tool) => tool.name === AUDIENCE_CONSULT);
  const directText = thread.engine ? directPrompt(store, thread.project_id) : undefined;
  const system = () =>
    directText !== undefined
      ? { text: directText, parts: systemParts(directText, []) }
      : systemFor(
          store,
          turn,
          skills,
          deps.profileRoots ?? [],
          deps.build,
          deps.vm?.hasThread(thread.id) ? AGENT_WORKSPACE : scratchDir(store, deps.home, thread),
          Boolean(deps.desktopLinked?.()) && !deps.hasCap?.(COMPUTER_CAP),
          prepared.told,
          sealedConsultDraft,
          audience.kind === "contact" ? attentionLines(tools) : [],
        );
  const explicitConsult = sealedConsultDraft ? requestedRoomConsult(store, run) : undefined;
  const mailAnnouncement = turn.input.origin.kind === "mail" && turn.input.origin.source === "email";
  let initialNote: ChatItem | undefined;
  const io = (): TurnIO => ({
    agent: policy.agent,
    thread,
    run,
    system: system().text,
    history,
    input,
    ...(initialNote ? { initialNote } : {}),
    tools: explicitConsult ? [] : tools.map(toSpec),
    ...(mirror ? { mirrorsPlan: true } : {}),
    steps: stepsFor(store, run),
    models: [],
    signal,
    sessionId: undefined,
    outside: () => exec.untrusted,
    // A consultation can replace the draft at completion; only validated text may enter the panel.
    onText: (draft) => {
      if (!sealedConsultDraft && turn.input.origin.kind !== "mail") display.text(draft);
    },
    onThinking: (thinking) => {
      if (!sealedConsultDraft) display.thinking(thinking);
    },
    onModel: (model) => display.setModel(model, model !== undefined),
    // Kept as it grows: a turn that fails or is canceled still shows what it spent.
    onUsage: (u) => {
      run = store.runs.patch(run, { usage: u });
    },
    execute: async (id, name, args, step) => {
      if (mailAnnouncement) return { ok: false, text: "Email announcements cannot call tools." };
      if (explicitConsult) return { ok: false, text: "No tools may be called after an explicit room consultation." };
      const out = await exec.execute(id, name, args, step);
      if (name !== AUDIENCE_CONSULT || !out.ok || !out.text.startsWith("reply:\n")) return out;
      return { ...out, text: publicationInstruction(out.text) };
    },
    approve: mailAnnouncement ? async () => false : exec.approve,
    refusal: exec.refusal,
    observe: exec.observe,
    showImage: (file) => showImage(deps, { thread, run, display, owner: audience.kind === "owner" }, file),
    takeSteered: () => {
      const taken = deps.takeSteered();
      if (taken.some((t) => !t.startsWith(OWNER_ADDS) || !ownerText(t))) exec.othersSpoke();
      // The owner's words sit in the chat below what the agent said so far: its next words go below them.
      if (taken.some((t) => t.startsWith(OWNER_ADDS))) run = store.runs.patch(run, { message_id: display.below().id });
      return taken;
    },
    ...(deps.stepSignal ? { stepSignal: deps.stepSignal } : {}),
    alive: deps.alive ?? (() => {}),
    log: (items) => store.modelLog.append(thread.id, run.id, items),
  });

  // The snapshot is taken while the turn is prepared, and done before anything can change the folder.
  await before;
  // What the model is sent and which engine answers, kept in one commit (DECISIONS.md#d-251).
  const chosen = store.tx(() => {
    keepContext(store, { run, system: system(), input, blocks: prepared.blocks, tools, history });
    try {
      const engine = enginePick(deps, turn, start, history);
      if (deps.vm?.hasThread(thread.id) && engine.harness !== "native")
        throw new Error("a computer chat runs on APX's own harness only");
      harness = engine.harness;
      run = store.runs.patch(run, { harness });
      return { engine };
    } catch (err) {
      return { err };
    }
  });
  try {
    if ("err" in chosen) throw chosen.err;
    if (explicitConsult) {
      const result = await exec.execute(`${run.id}-consult`, AUDIENCE_CONSULT, { kind: explicitConsult });
      initialNote = systemNote(
        result.ok && result.text.startsWith("reply:\n")
          ? publicationInstruction(result.text)
          : result.ok && result.text === "usage"
            ? "APX will publish the measured usage. Do not calculate or report it yourself."
            : "No reply was approved for this consultation. Do not answer or hand it off.",
      );
    }
    const outcome = await runEngine(deps, chosen.engine, { io, input, signal, thread, run: () => run });
    // An engine keeps its own session: what it read from outside stays in its context for the next turns too.
    if (thread.engine && exec.untrusted && !startedUntrusted)
      store.modelLog.append(thread.id, run.id, [{ role: "user", content: OUTSIDE_IN_SESSION }]);
    run = await finishRun(store, {
      run,
      thread,
      display,
      exec,
      outcome,
      log: deps.log,
      before,
      signal,
      explicitConsult: Boolean(explicitConsult),
    });
  } catch (err) {
    run = failRun(deps, { run, turn, display, signal, err });
  }
  return end(run);
}

/** A picture the engine made on its own, kept as the chat's media; local files reach only the owner's chats. */
async function showImage(
  deps: TurnDeps,
  t: { thread: Thread; run: RunRecord; display: Display; owner: boolean },
  file: string,
): Promise<void> {
  if (!t.owner) return;
  const version = folderPolicyVersion(deps.store, t.thread);
  try {
    const m = await saveLocalAttachment(
      deps.home,
      deps.store,
      path.dirname(file),
      t.thread.id,
      path.basename(file),
      false,
      () => {
        const currentRun = deps.store.runs.get(t.run.id);
        const currentThread = deps.store.threads.get(t.thread.id);
        if (currentRun?.state !== "working" || !currentThread || audienceOf(deps.store, currentThread).kind !== "owner")
          throw new Error("the chat can no longer receive this image");
        checkFolderPolicy(deps.store, t.thread, version);
      },
    );
    if (m.kind !== "image") return;
    t.display.upsert((p) => p.type === "image" && p.media_id === m.id, {
      type: "image",
      media_id: m.id,
      mime: m.mime,
      alt: "Generated image",
    });
  } catch (err) {
    deps.log.warn({ run: t.run.id, err: errorMessage(err, 200) }, "could not show a generated image");
  }
}

/** Kept in an engine thread's log once its session has read outside content, so later turns start untrusted. */
export const OUTSIDE_IN_SESSION = untrusted(
  "session_note",
  {},
  "This engine session read content from outside APX in an earlier turn; it is still in its context.",
);

/** A message routine's text, as the run's answer: delivered to the owner like any routine's, with no model call. */
function sendAsIs(store: Store, t: { run: RunRecord; thread: Thread; display: Display; text: string }): RunRecord {
  t.display.finalText(t.text);
  const run = store.runs.setState(t.run, "completed", undefined, { reason: "normal" });
  store.threads.patch(t.thread.id, { state: "idle", preview: previewOf(t.text) });
  return run;
}

/** A routine's run whose pre-command said the model is not needed (or a shell routine): done, without a model call. */
function skipModel(
  store: Store,
  t: { run: RunRecord; thread: Thread; display: Display; action?: Routine["action"] | undefined },
): RunRecord {
  if (t.action === "shell") t.display.notice("info", "routine.shell", "Ran the command.");
  else if (t.action === "watch")
    t.display.notice("info", "routine.watch.quiet", "Nothing new to watch: the model was not called.");
  else if (t.action === "relay")
    t.display.notice("info", "routine.relay.quiet", "No team news to tell: the model was not called.");
  else
    t.display.notice(
      "info",
      "routine.skipped",
      "The model was not called; the pre-command's result did not ask for it.",
    );
  const run = store.runs.setState(t.run, "completed", undefined, { reason: "normal" });
  store.threads.patch(t.thread.id, { state: "idle", preview: previewOf("Ran without calling the model.") });
  return run;
}

/** The model's view of the thread and this turn's framed input (with notes and the roster when they apply). */
async function buildContext(deps: TurnDeps, turn: Turn, run: RunRecord, mode: Autonomy) {
  const { store } = deps;
  const { agent, thread } = turn;
  // A contact's turn knows nothing of the owner's: no notes, no roster, no skills. An engine session is the engine
  // itself: none of an agent's notes, roster, skills or framing either.
  const direct = Boolean(thread.engine);
  const sealed = turn.audience.kind === "contact" || direct;
  const ctxState = store.threads.context(thread.id);
  // A bot of a Flow keeps no memory; a Flow step that may not delegate needs no roster (DECISIONS.md#d-172).
  const step = ctxState.flow_step;
  const remembers = !sealed && !step?.bot && memorySettings(store).mode !== "off";
  // A public room's turn reads the room's latest messages instead of a history of its own.
  const room = turn.audience.kind === "contact" ? turn.audience.room : undefined;
  const entries = visibleHistory(store, thread, agent.id);
  const budget = chatHistoryBudget(store, thread.id, agent, deps.contextWindow);
  const projected = room ? { items: [] as ChatItem[], from: 0 } : project(entries, budget, ctxState.compaction);
  const { from } = projected;
  const roster = rosterBlock(agent, store.agents.list(), thread, (a) =>
    worksIn(store.projects, a.project_id, thread.project_id),
  );
  const told = sectionsFor(deps, turn, mode);
  // An agent allowed the computer reads its state each turn, as the owner sees it in the panel.
  const vm = deps.vm;
  const allowed = vm && !sealed && vm.permitted(agent.id, thread.id);
  const computer = !allowed
    ? undefined
    : vm.serves(thread.id)
      ? computerBriefing(await vm.status(thread.id, true), agent.id, thread.id, told.computer === "chat")
      : thread.kind === "home" && told.computer !== "home"
        ? HOME_COMPUTER
        : undefined;
  // A worker delegates to no one: it needs no roster.
  // Nor does the super-agent answering a contact's agent: the team is not that contact's business.
  // Home does the work itself and finds a teammate with list_agents (DECISIONS.md#d-322).
  const rosterChanged =
    !sealed &&
    thread.kind !== "home" &&
    !isConsult(thread) &&
    !turn.worker &&
    (!step || step.delegate) &&
    (ctxState.roster_hash !== roster.hash || ctxState.roster_agent !== agent.id);
  const here = sealed ? [] : skillsFor(store, { home: deps.home, apps: deps.skillApps }, thread.project_id);
  const available = agentSkills(agent, here);
  // A skill named with "/name" goes in as asked; otherwise skills are weighed while notes are recalled (both wait on
  // the embedding engine).
  const mail = turn.input.origin.kind === "mail";
  // With a hat on, its skills are the ones offered for the message; the catalog stays, so the prompt keeps its prefix.
  const worn = sealed ? undefined : hatOn(store, thread, agent);
  const offered = worn?.skills?.length ? agentSkills(worn, here) : available;
  const asked = mail ? undefined : askedSkill(turn.input.text, offered);
  const picking = mail
    ? undefined
    : asked
      ? Promise.resolve(askedPick(asked))
      : deps.skills?.pick(turn.input.text, offered);
  const recalled = remembers
    ? await recallFor(
        store,
        deps.memory.search,
        agent.id,
        thread,
        memoryQuery(store, thread.id, turn.input.text),
        ctxState,
        from,
        // A chat working a task is about that task, like a helper's turn: no standing global notes.
        isConsult(thread) ? "project" : turn.input.origin.kind === "agent" || Boolean(thread.task_id),
      )
    : {};
  const chats = remembers
    ? await recallChats(store, deps.memory, agent.id, thread, turn.input.text, {
        excludeRuns: visibleMemoryRuns(store, entries, from, run.id),
      })
    : undefined;
  const picked = await picking;
  // "Do it here" on a project's card: that project's notes and skills, for this turn only (DECISIONS.md#d-322).
  const focus = sealed ? undefined : projectFocus(store, thread, turn.input);
  const focused = focus
    ? await projectFocusBlock(store, {
        search: deps.memory.search,
        roots: { home: deps.home, apps: deps.skillApps },
        agent,
        thread: thread.id,
        project: focus,
        text: turn.input.text,
        remembers,
      })
    : undefined;
  // A plugin's context is for the owner's own turns only (not other agents', apps' or contacts'), as outside data.
  const o = turn.input.origin;
  // Kept on the task as written, once the message is taken: no agent retells it, and one edited or taken back in line
  // leaves nothing behind (DECISIONS.md#d-326).
  if (o.kind === "user" && o.about_task) store.tasks.heard(o.about_task, ownerWordsOf(store, run.id));
  const ownerTurn =
    o.kind === "user" ||
    o.kind === "input_answer" ||
    o.kind === "routine" ||
    (o.kind === "channel" && o.role === "owner");
  const extra =
    !sealed && ownerTurn && deps.hooks
      ? await deps.hooks.context({
          thread: { id: thread.id, kind: thread.kind, title: thread.title, project_id: thread.project_id },
          agent: { id: agent.id, name: agent.name },
          text: turn.input.text.slice(0, 4000),
        })
      : undefined;
  // In a contact's chat the owner's own words (typed in the app) say what to answer that contact (a room's: roomInput).
  const said =
    turn.audience.kind === "contact" && !turn.audience.room && o.kind === "user"
      ? ownerInstruction(turn.audience.name, turn.input.text)
      : turn.input.text;
  const files = attachmentsBlock(
    store,
    turn.input.attachments ?? [],
    turn.audience.kind === "contact" ? undefined : { home: deps.home, thread },
  );
  const liveThread = store.threads.get(thread.id);
  if (!liveThread || liveThread.project_id !== thread.project_id || !liveThread.agent_ids.includes(agent.id))
    throw new Error("chat access changed while preparing its context");
  const ownerSpeaks = o.kind === "user" || o.kind === "input_answer" || (o.kind === "channel" && o.role === "owner");
  const memoryBlock =
    memorySettings(store).mode !== "off" ? memoryText(recalled.text, chats?.render(), ownerSpeaks) : "";
  const images = (turn.input.attachments ?? []).filter((a) => a.kind === "image");
  const message = (text: string): InputBlock[] => [{ name: "message", text }];
  // A resumed turn already has its message in the history: it only learns why it stopped.
  const resumeNote =
    turn.input.resume_of && store.runs.get(turn.input.resume_of)?.end_reason === "provider_limit"
      ? LIMIT_RESUME_NOTE
      : RESUME_NOTE;
  const framed = !turn.input.resume_of && !room && !direct;
  const all: InputBlock[] = turn.input.resume_of
    ? message(String(systemNote(resumeNote).content))
    : room
      ? message(
          roomInput(store, {
            threadId: thread.id,
            runId: run.id,
            agentName: agent.name,
            from: o.kind === "channel" ? o.name : "your owner",
            owner: o.kind !== "channel" || o.role === "owner",
            text: said,
            app: o.kind === "user",
          }),
        )
      : direct
        ? // An engine session gets no header, but a result or outside text still says what it is and what to do.
          message(o.kind === "go_on" ? said : frameInput(o, files ? `${said}\n\n${files}` : said))
        : turnBlocks({
            origin: turn.input.origin,
            text: files ? `${said}\n\n${files}` : said,
            now: new Date(),
            roster: rosterChanged ? roster.text : undefined,
            memory: memoryBlock,
            project: focused,
            hat: worn
              ? hatText(store, worn)
              : !sealed && store.threads.context(thread.id).hat_off
                ? HAT_OFF
                : undefined,
            skills: picked?.block || undefined,
            task: taskBlock(store, thread),
            aboutTask: o.kind === "user" && o.about_task ? aboutTaskBlock(store, o.about_task) : undefined,
            plan: chatPlanBlock(store, thread),
            work: sealed
              ? undefined
              : [
                  promotedBrief(store, thread),
                  followsBrief(store, thread),
                  workStateBlock(store, thread, entries, from, ctxState.compaction),
                ]
                  .filter(Boolean)
                  .join("\n") || undefined,
            flowEditor: ownerTurn ? flowEditorBlock(store, thread.id) : undefined,
            extension: extra ? untrusted("extension_context", { from: extra.from }, extra.text) : undefined,
            waiting: !sealed && ownerTurn && o.kind !== "routine" ? waitingBlock(store, agent.id) : undefined,
            retired: turn.retired && retiredBlock(turn.retired),
            timeZone: ownerTimeZone(store),
            channel: channelKindOf(store, o, turn.input.reply_to === null ? null : turn.input.reply_to?.channel),
            noReactions: reactionsOff(store, o, turn.input.reply_to === null ? null : turn.input.reply_to?.channel),
            voice:
              o.kind === "channel" &&
              (Boolean(store.threads.context(thread.id).voice_replies) ||
                (thread.kind === "home" && voiceWhileDriving(store))),
            driving: ownerTurn && thread.kind === "home" && ownerDriving(store),
            // A contact turn with no tools makes no call that could wait: it needs no mode.
            mode: turn.audience.kind === "contact" && !told.mode ? undefined : mode,
            told,
            workspace: deps.vm?.hasThread(thread.id)
              ? told.onComputer
                ? `Folder: ${AGENT_WORKSPACE}, on the shared Linux computer`
                : COMPUTER_WORKSPACE(AGENT_WORKSPACE)
              : workspaceBlock(thread, readOnlyFolders(store, thread), workDir(store, deps.home, thread), told),
            computer,
            release: ownerTurn ? releaseBlock(store.threads.context(thread.id).release) : undefined,
            feedback: o.kind === "routine" ? ratingNote(store, `routine:${o.name}`) || undefined : undefined,
            research: ownerTurn && o.kind !== "routine" ? discoveryReplyContext(store, thread.id, agent.id) : undefined,
            // The owner's channel lands in Home: what went out on it meanwhile is what they may be answering.
            meanwhile:
              thread.kind === "home" && (o.kind === "user" || (o.kind === "channel" && o.role === "owner"))
                ? sentMeanwhile(store, thread.id, run.id)
                : undefined,
            lastTalk:
              turn.audience.kind === "owner" && unasked(o)
                ? lastTalk(store, thread, new Date(), ownerTimeZone(store), run.id)
                : undefined,
          });
  // What the model still reads above unchanged is not sent again (block-deltas.ts); a state it was shown ends aloud.
  const seen = new Set(entries.flatMap((e) => (e.seq >= from ? [e.seq] : [])));
  const delta = framed
    ? changedBlocks(
        all,
        ctxState.blocks_shown?.[agent.id],
        (at) => seen.has(at),
        new Set(["hat", "task", "plan", "computer", ...(ownerTurn ? ["waiting", "flow editor", "driving"] : [])]),
      )
    : undefined;
  const blocks = delta?.blocks ?? all;
  const input: ChatItem & { role: "user" } = turn.input.resume_of
    ? (systemNote(resumeNote) as ChatItem & { role: "user" })
    : {
        role: "user",
        ...(images.length ? { images: images.map((a) => ({ media_id: a.media_id, mime: a.mime })) } : {}),
        content: room || direct ? (blocks[0] as InputBlock).text : joinInput(blocks),
      };
  const history = room
    ? []
    : project(visibleHistory(store, thread, agent.id), budget, store.threads.context(thread.id).compaction).items;
  store.tx(() => {
    const at = store.modelLog.append(
      thread.id,
      run.id,
      [input],
      snapshotOf(store, input.content, memoryBlock, agent.id, thread.project_id),
    );
    // The seed of a session made from a delegated one, or from a chat kept to read, is in the history now: later turns read it there.
    const { promoted_from, follows } = store.threads.context(thread.id);
    const content = String(input.content ?? "");
    const seeded = seedIn(content, promoted_from) || briefIn(content, follows);
    if (rosterChanged || recalled.shown || delta || seeded)
      store.threads.mergeContext(thread.id, {
        ...(seeded ? { promoted_seeded: true } : {}),
        ...(rosterChanged ? { roster_hash: roster.hash, roster_agent: agent.id } : {}),
        ...(recalled.shown ? recalled.shown(at) : {}),
        ...(delta
          ? { blocks_shown: { ...store.threads.context(thread.id).blocks_shown, [agent.id]: delta.next(at) } }
          : {}),
      });
  });
  const hats = noHatsHere(store, thread) ? [] : hatsFor(store, agent);
  const skills = sealed ? "" : [skillCatalog(available), hatCatalog(hats)].filter(Boolean).join("\n\n");
  // A room's turn has no history of its own: only its run is in view.
  const inView = room ? new Set([run.id]) : windowRuns(entries, from, run.id);
  const onlyOwner =
    !room && ownerOnly(store, { run, thread, history, input, entries: entries.filter((e) => e.seq >= from) });
  return { history, input, blocks, skills, picked, inView, told, onlyOwner };
}

/** Only the owner answers a card: what a contact writes meanwhile does not take it from them (DECISIONS.md#d-331). */
const contactSpoke = (audience: Audience, o: NonNullable<RunRecord["input"]>["origin"]): boolean =>
  audience.kind === "contact" && o.kind !== "user" && !(o.kind === "channel" && o.role === "owner");

/** The fixed instructions this chat's turns call for, told once in its system prompt (context.ts sectionLines). */
function sectionsFor(deps: TurnDeps, turn: Turn, mode: Autonomy): Sections {
  const { store, vm } = deps;
  const { thread, agent, audience } = turn;
  if (thread.engine || (audience.kind === "contact" && audience.room)) return {};
  const contact = audience.kind === "contact";
  const on = store.settings.read("channels").filter((c) => c.enabled);
  const typeOf = (id: string) => on.find((c) => c.id === id)?.type ?? id;
  // A contact's chat hears from its own channel; Home from every one the owner writes on.
  const types = contact
    ? [typeOf(thread.channel?.id ?? "")]
    : thread.kind === "home"
      ? [...new Set([...on.map((c) => c.type), ...(store.settings.read("imessage").on ? ["imessage"] : [])])]
      : [];
  const chats = types.filter((t) => CHAT_CHANNELS.has(t));
  // A contact with no tools makes no call that could wait for the owner.
  const acts = !contact || turn.web || contactToolNames(contactHolder(audience)).size > 0;
  const allowed = !contact && vm?.permitted(agent.id, thread.id);
  return {
    mode: acts ? mode : undefined,
    chats,
    ownerChats: contact ? [] : chats,
    voice: chats.length > 0 && Boolean(store.threads.context(thread.id).voice_replies),
    stickers: chats.some((t) => store.stickers.known(t, 1).length > 0),
    computer: allowed ? (vm?.serves(thread.id) ? "chat" : thread.kind === "home" ? "home" : undefined) : undefined,
    onComputer: Boolean(vm?.hasThread(thread.id)),
    write: thread.cwd && thread.write ? thread.write : undefined,
    // Project agents edit its files from task chats too, not only from a code folder's chat.
    edits:
      thread.cwd && thread.write
        ? thread.write !== "read-only"
        : !contact && acts && mode !== "plan" && Boolean(thread.project_id ?? agent.project_id),
    task: !contact && !turn.worker && Boolean(thread.task_id),
    home: !contact && !turn.worker && thread.kind === "home" && agent.kind === "secretary",
  };
}

/** "2.1.1 (commit 75d71df)"; a checkout's placeholder version reads as a development build. */
export function apxBuild(b: { version: string; code_sha: string }): string {
  const sha = b.code_sha && b.code_sha !== "unknown" ? `commit ${b.code_sha.slice(0, 7)}` : "";
  if (b.version === "0.0.0") return `a development build${sha ? ` (${sha})` : ""}`;
  return `${b.version}${sha ? ` (${sha})` : ""}`;
}

/** The system prompt and its parts (what the owner or a project wrote in it, and APX's own text: systemParts). */
function systemFor(
  store: Store,
  turn: Turn,
  skills: string,
  roots: readonly ProfileRoot[],
  build?: { version: string; code_sha: string },
  scratch = "",
  computerOff = false,
  told: Sections = {},
  canConsult = false,
  services: string[] = [],
): { text: string; parts: PromptPart[] } {
  const lang = store.settings.get("owner_language") || "es";
  const plain = (text: string) => ({ text, parts: systemParts(text, []) });
  if (turn.audience.kind === "contact")
    return plain(
      turn.audience.room
        ? roomPrompt(turn.agent, turn.audience.room, lang, turn.web, turn.audience.account, canConsult, services)
        : contactPrompt(turn.agent, turn.audience, lang, turn.web, [...services, ...sectionLines(told)]),
    );
  // The thread's project when it has one (a global agent working there needs its AGENTS.md too).
  const projectId = turn.thread.project_id ?? turn.agent.project_id;
  if (turn.worker) {
    const project = projectId ? store.projects.get(projectId) : undefined;
    const bot = store.threads.context(turn.thread.id).flow_step?.bot;
    const text = bot
      ? flowBotPrompt(turn.worker, lang, project, skills, scratch, told)
      : workerPrompt(turn.worker, turn.agent, lang, project, skills, scratch, told);
    return {
      text,
      parts: systemParts(text, [
        ["instructions", turn.worker.instructions],
        ["agents_md", project?.context && agentsMdOf(project)],
        ["skills", skills],
      ]),
    };
  }
  // Answering a contact's agent, the super-agent works from the project alone: none of its own profile, personality,
  // instructions or place in the team, nor what the owner wrote about themselves (DECISIONS.md#d-269).
  const consult = isConsult(turn.thread);
  const agent = consult
    ? { ...turn.agent, personality: undefined, prompt: "" }
    : { ...turn.agent, prompt: ownWords(store, turn.agent) };
  const role = turn.agent.kind === "secretary" && !consult ? profileBlock(store, roots) : "";
  const project = projectBrief(store, projectId);
  const identity = ownerIdentity(store);
  const owner = consult ? { ...identity, about: "" } : identity;
  const text = systemPrompt(
    agent,
    turn.thread,
    lang,
    project,
    skills,
    role,
    owner,
    build ? apxBuild(build) : "",
    scratch,
    computerOff,
    channelsOn(store),
    told,
    consult ? "" : placeOf(store, turn.agent),
    panelMode(store) === "simple" && !consult,
    !consult && store.settings.read("discovery").enabled,
  );
  return {
    text,
    parts: systemParts(text, [
      ["profile", role],
      ["personality", agent.personality],
      ["instructions", agent.prompt],
      ["owner", owner.about],
      ["agents_md", project?.context && agentsMdOf(project)],
      ["org", project?.org ? orgText(project.org) : undefined],
      ["project_memory", project?.memory],
      ["skills", skills],
    ]),
  };
}

/** The agent's place in its team: whom its `parent:` names (in its own project first) and the super-agent. */
function placeOf(store: Store, agent: AgentRecord): string {
  const found = agent.parent ? store.agents.resolve(agent.parent, agent.project_id ?? undefined) : undefined;
  const boss = found && "agent" in found ? found.agent : undefined;
  const head = store.agents.list().find((a) => a.kind === "secretary");
  const named = (a: AgentRecord | undefined) => (a ? { name: a.name, id: a.id } : undefined);
  return teamPlace(agent, boss && boss.id !== agent.id ? named(boss) : undefined, named(head));
}

/**
 * An engine session runs its CLI with the model the chat picked (one of that CLI's), else the CLI's default. Any other
 * chat runs our loop over the chosen model and the router's chain; a CLI ref saved before D-043 is skipped.
 */
function enginePick(deps: TurnDeps, turn: Turn, start: RunRecord, history: ChatItem[]): Engine {
  // The chat's own model (picked in its composer, else the owner's for its task) first, then the agent's, then the
  // install default. The agent's own fallbacks back whichever model the chat runs on (DECISIONS.md#d-195).
  const chosenHere = chatChoice(deps.store, turn.thread.id);
  const own = turn.thread.engine;
  // The session is the engine, not the agent that opened it: never the agent's model (DECISIONS.md#d-274).
  if (own) {
    const ref = chosenHere?.model && engineOf(chosenHere.model) === own ? chosenHere.model : own;
    return { harness: harnessOf(ref), refs: [ref] };
  }
  const fallbacks = chosenHere?.fallbacks ?? turn.agent.model_choice?.fallbacks;
  const hat = hatOn(deps.store, turn.thread, turn.agent);
  const picked = chosenHere ?? (hat && hatChoice(deps.store, hat)) ?? turn.agent.model_choice;
  const chosen = picked && fallbacks ? { ...picked, fallbacks } : picked;
  const settings = modelSettings(deps.store);
  const refs = candidates(chosen ?? settings.defaultChoice(), settings.router(), {
    text: turn.input.text,
    context_chars: history.reduce((n, m) => n + String(m.content ?? "").length, 0),
    // An image earlier in the chat still travels with each call: the model must be able to see it.
    has_image:
      Boolean(turn.input.attachments?.some((a) => a.kind === "image")) ||
      history.some((m) => m.role === "user" && Boolean(m.images?.length)),
    channel: turn.thread.channel?.id ?? "app",
    trigger: start.trigger,
    agent_kind: turn.agent.kind,
  }).filter((r) => !isCliRef(r));
  if (!refs.length)
    throw new Error(
      "no model chosen for this agent and the router has none; connect a model API in Settings → Engines and models",
    );
  return { harness: "native", refs };
}

/** Runs the turn on its engine. A CLI resumes its own session and keeps its id; our log keeps its answer too. */
async function runEngine(
  deps: TurnDeps,
  engine: Engine,
  t: {
    io: () => TurnIO;
    input: ChatItem & { role: "user" };
    signal: AbortSignal;
    thread: Thread;
    run: () => RunRecord;
  },
): Promise<TurnOutcome> {
  const { store } = deps;
  const session = t.thread.engine;
  const resumed = session ? store.harnessSessions.get(t.thread.id, session) : undefined;
  const outcome = await deps.harnesses.get(engine.harness).run({
    ...t.io(),
    models: engine.refs,
    sessionId: resumed,
    input: t.input,
  });
  if (outcome.sessionUsage) {
    const before =
      session && outcome.sessionId ? store.harnessSessions.total(t.thread.id, session, outcome.sessionId) : undefined;
    const share = turnShare(outcome.sessionUsage, before, Boolean(resumed) && resumed === outcome.sessionId);
    if (share) outcome.usage = share;
    else deps.log.warn({ run: t.run().id }, "no earlier total for this engine session: the turn's tokens are unknown");
  }
  if (session) {
    if (outcome.sessionId) store.harnessSessions.set(t.thread.id, session, outcome.sessionId, outcome.sessionUsage);
    store.modelLog.append(t.thread.id, t.run().id, [{ role: "assistant", content: outcome.text || null }]);
  }
  t.signal.throwIfAborted();
  return outcome;
}

/**
 * This turn's share of an outside session's running total. A session APX goes on with but holds no total for (one
 * brought in from outside) has spent an unknown part of it before: no figure rather than a wrong one.
 */
export function turnShare(total: Usage, before: Usage | undefined, resumed: boolean): Usage | undefined {
  if (!before) return resumed ? undefined : total;
  const input = Math.max(0, total.input - before.input);
  const cached = Math.min(input, Math.max(0, (total.cached ?? 0) - (before.cached ?? 0)));
  return { input, output: Math.max(0, total.output - before.output), ...(cached ? { cached } : {}) };
}

type FolderChanges = Awaited<ReturnType<typeof gitChanges>>;

/** The answer is in: final text (or an honest notice), the code changes card, usage, and the thread back to idle. */
async function finishRun(
  store: Store,
  t: {
    run: RunRecord;
    thread: Thread;
    display: Display;
    exec: Executor;
    outcome: TurnOutcome;
    explicitConsult: boolean;
    log: Log;
    /** The folder's snapshot when the turn started (changes.ts), when there was one. */
    before?: Promise<string | undefined> | undefined;
    signal: AbortSignal;
  },
): Promise<RunRecord> {
  const { thread } = t;
  let changes: FolderChanges;
  if (worksInFolder(thread) && thread.cwd) {
    t.display.close();
    const from = await t.before;
    changes = from ? await turnChanges(thread.cwd, from) : await gitChanges(thread.cwd);
  }
  t.signal.throwIfAborted();
  // The answer and the run's end in one commit (DECISIONS.md#d-251).
  return store.tx(() => endRun(store, { ...t, changes }));
}

function endRun(
  store: Store,
  t: Omit<Parameters<typeof finishRun>[1], "before"> & { changes: FolderChanges },
): RunRecord {
  const { display, thread, outcome, changes } = t;
  display.close();
  // The message names the effort too (a model ref); the run keeps the bare model for usage and context windows.
  if (outcome.modelConfirmed !== false)
    display.setModel(outcome.effort ? `${outcome.model}#${outcome.effort}` : outcome.model, outcome.modelConfirmed);
  // The chosen model failed and another answered: the owner sees which and why, the log keeps it too.
  const first = outcome.failed?.[0];
  if (first) {
    t.log.warn(
      { run: t.run.id, failed: outcome.failed, answered: outcome.model },
      "model failed, the next one answered",
    );
    display.notice(
      "warn",
      "engine.fallback",
      `${first.model} did not answer (${first.why}); went on with ${outcome.model}.`,
      {
        vars: { model: first.model, why: first.why, to: outcome.model },
        ...(outcome.failed && outcome.failed.length > 1
          ? { detail: outcome.failed.map((f) => `${f.model}: ${f.why}`).join("\n") }
          : {}),
      },
    );
  }
  if (changes && !display.message.parts.some((p) => p.type === "changes" && p.edits && !p.scratch))
    display.upsert((p) => p.type === "changes" && !p.scratch, changes);
  const window = outcome.usage?.window ?? (outcome.usage?.context ? contextWindow(outcome.model) : undefined);
  const usage = outcome.usage && { ...outcome.usage, ...(window ? { window } : {}) };
  let run = store.runs.patch(t.run, {
    ...(outcome.modelConfirmed !== false ? { model: outcome.model } : {}),
    ...(usage ? { usage } : {}),
  });
  const proposed = outcome.text.trim();
  const consult = run.trigger === "channel" ? consultStep(store, run.id) : undefined;
  const approved = consult && !outcome.outOfSteps ? consultText(store, run) : undefined;
  // An exact echo approves delivery, but the registered answer remains the only source of public text.
  const publishConsult =
    consult?.args.kind === "usage" ? outcome.usageComplete : proposed === PUBLISH_CONSULT || proposed === approved;
  const text =
    consult || t.explicitConsult
      ? publishConsult
        ? (approved ?? "")
        : ""
      : run.trigger === "channel" && proposed === PUBLISH_CONSULT
        ? ""
        : proposed;
  const empty = t.exec.toolsRan ? "Finished without a message." : "The model gave no answer.";
  if (consult) {
    const record = consultationRecord(store, run, text);
    if (record) display.upsert(() => false, record);
  }
  const quietMail = t.run.input?.origin.kind === "mail" && (!text || isSkip(text));
  if (consult || text !== proposed || text) display.finalText(quietMail ? "" : text);
  if (!text && !quietMail) display.notice("info", "run.empty", empty);
  // Out of steps is not finished: the owner and any caller see it, never a plain completion.
  if (outcome.outOfSteps) display.notice("warn", "run.stepLimit", STEP_LIMIT, { vars: {} });
  // Only our own loop can tell; an outside engine's completed turn keeps no reason.
  const end = outcome.outOfSteps ? "step_limit" : (run.harness ?? "native") === "native" ? "normal" : undefined;
  run = store.runs.setState(run, "completed", undefined, end && { reason: end });
  store.threads.patch(thread.id, {
    // A question or confirmation the turn stopped waiting for is still the owner's to answer.
    state: store.inputs.blocks(thread.id) ? "input-required" : "idle",
    ...(!quietMail || outcome.outOfSteps
      ? {
          preview: previewOf(
            quietMail ? STEP_LIMIT : text || (t.exec.toolsRan ? "Finished without a message." : "No answer."),
          ),
          unread: (store.threads.get(thread.id)?.unread ?? 0) + news(t.run),
        }
      : {}),
  });
  return run;
}

const STEP_LIMIT = "Ran out of steps for this turn: this is a report of what is done and left, not a final answer.";

/** A delegated turn's answer is read in its caller's card, not in the delegated chat: it marks nothing unread there. */
const news = (run: RunRecord) => (run.trigger === "a2a" ? 0 : 1);

/**
 * Canceled or failed: a notice saying why, the model log closed honestly, the run and thread marked. Cut off by
 * APX shutting down: left as it is for the next boot (see recovery.ts).
 */
function failRun(
  deps: TurnDeps,
  t: { run: RunRecord; turn: Turn; display: Display; signal: AbortSignal; err: unknown },
): RunRecord {
  const { store } = deps;
  t.display.close();
  // APX is stopping, not the turn failing: it stays open, and the next boot closes its log and picks it back up.
  if (t.signal.reason instanceof Shutdown) return store.runs.get(t.run.id) ?? t.run;
  const canceled = t.signal.reason instanceof Canceled;
  // An engine killed for running out of time reports "aborted": the owner should read why.
  const reason =
    t.signal.reason instanceof DeadlineExceeded
      ? t.signal.reason.message
      : t.err instanceof Error
        ? t.err.message
        : String(t.err);
  const short = reason.split("\n")[0]?.slice(0, 200) ?? reason;
  // The provider's usage limit, not the agent: it says when it lifts, when the provider said so.
  const limit = !canceled && t.err instanceof ProviderError && t.err.limit ? t.err : undefined;
  const until = limit?.resetsAt ? resetLabel(limit.resetsAt, ownerTimeZone(store)) : undefined;
  const message = canceled
    ? "Canceled."
    : limit
      ? `Stopped by the model provider's usage limit${until ? `, which lifts at ${until}` : " (it did not say when it lifts)"}.`
      : `Could not finish: ${short}`;
  if (!canceled) deps.log.warn({ thread: t.turn.thread.id, agent: t.turn.agent.id, err: reason }, "run failed");
  // Why, in a person's words when it is a known kind (no connection, too slow…); the raw reason stays as its detail.
  const kind =
    canceled || limit ? undefined : failureOf(reason, t.signal.reason instanceof DeadlineExceeded ? "deadline" : null);
  const known = kind && kind !== "other" ? kind : undefined;
  // Every model tried and none answered (out of quota, signed out, down): said as such, the reasons below it.
  const noModel = t.err instanceof ProviderError && !known;
  if (canceled) t.display.notice("info", "run.canceled", message);
  else
    t.display.notice(
      "error",
      noModel ? "run.noModel" : "run.failed",
      limit ? message : noModel ? "No model could answer." : message,
      {
        vars: limit
          ? until
            ? { variant: "limit", until }
            : { variant: "limitUnknown" }
          : known
            ? { variant: known }
            : {},
        detail: reason.slice(0, 2000),
      },
    );
  // Cut by the owner's next message is not dropped: the model must not read it as "the owner no longer wants this".
  const why =
    t.signal.reason instanceof Superseded
      ? "A new message from the owner cut this turn off before you answered. What was asked here is still unanswered: answer it too in your next reply, unless the new message replaces it."
      : canceled
        ? "The owner canceled this turn."
        : `This turn failed: ${reason}`;
  closeTurnLog(store, t.run, why);
  const deadline = t.signal.reason instanceof DeadlineExceeded;
  const end = canceled ? "canceled" : limit ? "provider_limit" : deadline ? "deadline" : "failed";
  const run = store.runs.setState(t.run, canceled ? "canceled" : "failed", message, {
    reason: end,
    resets_at: limit?.resetsAt,
  });
  // A failure is news the owner has not seen yet; a cancel is their own doing.
  store.threads.patch(t.turn.thread.id, {
    state: canceled ? "canceled" : "failed",
    preview: previewOf(message),
    ...(canceled ? {} : { unread: (store.threads.get(t.turn.thread.id)?.unread ?? 0) + news(t.run) }),
  });
  return run;
}

/**
 * The project a turn works in, for its prompt: a real one with its kind and areas; the base project only once the
 * owner gave it a kind or areas (otherwise there is nothing to say about it).
 */
function projectBrief(store: Store, projectId: string | undefined): ProjectBrief | undefined {
  if (projectId) {
    const p = store.projects.get(projectId);
    if (!p) return undefined;
    const org = p.path && p.present ? readOrganization(p.path) : undefined;
    return { ...p, ...(org && (org.areas.length || org.roles.length) ? { org } : {}) };
  }
  const base = store.settings.read("base_project");
  const org = store.settings.read("base_org");
  const hasOrg = org.areas.length > 0 || org.roles.length > 0;
  if (!base.kind && !hasOrg) return undefined;
  return { name: base.name, ...(base.kind ? { kind: base.kind } : {}), ...(hasOrg ? { org } : {}) };
}
