// Composition root: config → identity → db/store → providers → harnesses → engine → router → transports.
// Only wiring lives here. Tests call createCore directly (with a temp home and fakes).

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accessOf, BROWSER_CAP, type HarnessId, TabInfo } from "@apx/protocol";
import {
  createDesktopInstaller,
  type DesktopInstaller,
  type DesktopInstallOptions,
} from "../../../packages/install/src/desktop.ts";
import { prepareLocalTarget } from "../../../packages/install/src/paths.ts";
import { desktopSessionEnv } from "../../../packages/install/src/session.ts";
import { createAccess, findTailscale, type TailscaleRun, tailscaleRunner } from "./access.ts";
import { accountClient } from "./account/client.ts";
import { createPhoneLinks } from "./account/phone-links.ts";
import { createAccount } from "./account/session.ts";
import { migrationBindings } from "./agent-migration/bindings.ts";
import { createAgentMigration } from "./agent-migration/service.ts";
import { createProjectReader, type ReadProjectFiles } from "./apc/project-reader.ts";
import { createApcSync } from "./apc/sync.ts";
import type { TemplateRoot } from "./apc/templates.ts";
import { createAttentionOffers } from "./attention-offers.ts";
import { createBus } from "./bus.ts";
import { type CarDeps, createCar } from "./car/service.ts";
import { actionLabel, CHAT_ACTIONS, chatText } from "./car/wording.ts";
import { builtinFactories } from "./channels/builtin-factories.ts";
import { retireConsult } from "./channels/consult-retired.ts";
import { settleContactRights } from "./channels/contact-rights-settled.ts";
import { canPublish } from "./channels/instagram-secret.ts";
import { createChannels } from "./channels/manager.ts";
import { carPresentation } from "./channels/notices.ts";
import type { AdapterFactory } from "./channels/types.ts";
import { type CoreConfig, OAUTH_CHATGPT } from "./config.ts";
import { coreLogSink } from "./core-log.ts";
import { startCheckpointer } from "./db/checkpointer.ts";
import { openDb, storeSize } from "./db/db.ts";
import { type DesktopOps, systemDesktop } from "./desktop.ts";
import { watchAgentReviews } from "./domain/agent-review.ts";
import { cleanUpCapturedNotes } from "./domain/memory-capture-cleanup.ts";
import { OWN_SERVICE } from "./domain/own-tools.ts";
import { adoptAccountName, ownerIdentity } from "./domain/owner.ts";
import { lineage } from "./domain/projects.ts";
import { parseRef } from "./domain/refs.ts";
import { TERMINAL } from "./domain/runs.ts";
import { HOME_THREAD_ID, seed } from "./domain/seed.ts";
import { createStore } from "./domain/store.ts";
import { announceRelease } from "./domain/whats-new.ts";
import { createAlarms } from "./engine/alarms.ts";
import { createAside } from "./engine/aside.ts";
import { createAttention } from "./engine/attention.ts";
import type { GrantedService } from "./engine/attention-tools.ts";
import { keepAwake, sleepWatch } from "./engine/awake.ts";
import { calendarReminders } from "./engine/calendar-reminders.ts";
import { createCalls } from "./engine/calls.ts";
import { contextualServices } from "./engine/contextual-services.ts";
import type { DiscoveryWeb } from "./engine/discovery-research.ts";
import { createDiskUpkeep } from "./engine/disk-upkeep.ts";
import { emailHomeCheck } from "./engine/email-home.ts";
import { createEngine, type RunTimers } from "./engine/engine.ts";
import { createGroups } from "./engine/group.ts";
import { createHatWords } from "./engine/hat-words.ts";
import { createAllHats } from "./engine/hats-switch.ts";
import type { InputWaits } from "./engine/inputs.ts";
import { mailCheck } from "./engine/mail-check.ts";
import { createMemoryIndex } from "./engine/memory-index.ts";
import { createMemoryMaintenance } from "./engine/memory-maintenance.ts";
import { createNoticePush } from "./engine/notice-push.ts";
import { createPermissions } from "./engine/permissions.ts";
import { continuePlan } from "./engine/plan-continue.ts";
import type { ProfileRoot } from "./engine/profiles.ts";
import { createScratchSweep, storeScratchState } from "./engine/scratch-sweep.ts";
import { createSkillPicker } from "./engine/skill-pick.ts";
import { compactBackupName, createRetention } from "./engine/store-retention.ts";
import { createDrafter } from "./engine/suggest.ts";
import { afterWorkTurn } from "./engine/task-work.ts";
import { wakeAfterCommand } from "./engine/terminal-wake.ts";
import type { ToolCall } from "./engine/turn.ts";
import { createUpkeep } from "./engine/upkeep.ts";
import { type ComputerConfig, createComputer } from "./environments/computer.ts";
import { managedVmConfig } from "./environments/managed.ts";
import { computerWatchdog } from "./environments/watchdog.ts";
import { errorMessage } from "./errors.ts";
import { createExtensionEvents } from "./extensions/events.ts";
import { flowHttpPolicy } from "./flow-http.ts";
import { notifyDestination } from "./flow-outward.ts";
import { createFlows } from "./flows.ts";
import { acpAgents } from "./harness/acp/agents.ts";
import { thisRunner, writeApxCommand } from "./harness/apx-command.ts";
import type { CliStatus } from "./harness/detect.ts";
import { which } from "./harness/detect.ts";
import { harnessEnv, useApxCommand, useUsualDirs } from "./harness/env.ts";
import { createHarnesses, type Harness } from "./harness/index.ts";
import { type Identity, readIdentity } from "./identity.ts";
import { createIdleTrim } from "./idle-memory.ts";
import { type IMessageOps, systemIMessage } from "./imessage.ts";
import { markV1Notes } from "./import/late.ts";
import { createAsana } from "./integrations/asana.ts";
import { calendarApi } from "./integrations/calendar.ts";
import { gmailApi } from "./integrations/gmail.ts";
import { createGoogle } from "./integrations/google.ts";
import { apxGoogleClient, clientFromPair } from "./integrations/google-client.ts";
import { GOOGLE, googleAt } from "./integrations/google-oauth.ts";
import { createLog, type Log } from "./log.ts";
import { mcpConfig } from "./mcp/config.ts";
import { agentFiles } from "./mcp/file-args.ts";
import { createMcp } from "./mcp/manager.ts";
import { createCatalog } from "./models/catalog.ts";
import { createNews } from "./news/news.ts";
import { RESEARCH_FROM_CHAT_NEWS } from "./news/research-from-chat.ts";
import { nodeChildEnv } from "./node-runtime.ts";
import { createNodeBroker } from "./nodes/broker.ts";
import { installChromeHost } from "./nodes/chrome-host.ts";
import { openOwnersChrome } from "./nodes/chrome-launch.ts";
import { createHeadlessBrowser } from "./nodes/headless-browser.ts";
import { createWidgetPages } from "./nodes/widget-pages.ts";
import { officeScheduler } from "./office-wiring.ts";
import { createOutside, type Outside } from "./outside/index.ts";
import { createOwnTools } from "./own-tools.ts";
import { createPageLinks } from "./page-links.ts";
import { createChatgptLogin } from "./providers/chatgpt-login.ts";
import { createLlm, type Llm, NO_KEY, type SignIn } from "./providers/llm.ts";
import { createLocalModels, firstByteBudget, localChat } from "./providers/local-models.ts";
import { createRefusedKeys } from "./providers/refused-keys.ts";
import { providerRegistry } from "./providers/registry.ts";
import { createPublicationService } from "./public-artifacts/service.ts";
import { createPublicCredentials } from "./public-credentials.ts";
import { nativePublicRoutes, publishedPublicRoutes } from "./public-routes.ts";
import { createPublicTunnel, type NgrokStart } from "./public-tunnel.ts";
import { localReleases, type ReleaseSource } from "./release-notes.ts";
import type { OwnersChrome } from "./rpc/browser.ts";
import { useLocalEmbedder } from "./rpc/embeddings.ts";
import { internalCaller } from "./rpc/internal.ts";
import { createRouter, type Dispatch } from "./rpc/router.ts";
import { taskAssets } from "./rpc/task-assets.ts";
import { PURGE_EVERY_MS, purgeDeletedTasks } from "./rpc/task-hold.ts";
import { useLocalModel } from "./rpc/transcription.ts";
import { channelSecret, systemSecretOwner } from "./secret-names.ts";
import { createSecrets, splitSecretName } from "./secrets.ts";
import {
  appPorts,
  builtinTools,
  coreHandlers,
  extensionStack,
  knownEngines,
  listen,
  panelEntry,
  reachableAt,
  servedPanel,
} from "./server-wiring.ts";
import { createCallAudio } from "./services/call-audio.ts";
import { callLineIndex, callName } from "./services/call-lines.ts";
import { CODEX_IMAGES, createCodexImages } from "./services/codex-images.ts";
import { createGreetings, wavPcm } from "./services/greetings.ts";
import { createLocalEmbeddings } from "./services/local-embed.ts";
import { createModelInstaller } from "./services/local-whisper.ts";
import { createNativeVoice } from "./services/native-voice.ts";
import { createPush } from "./services/push.ts";
import { createServices } from "./services/registry.ts";
import { mediaData } from "./services/uploads.ts";
import { createUv } from "./services/uv.ts";
import { createVoiceEngine, ENGINE, PORTABLE, PORTABLE_EARS, PORTABLE_MOUTH, REMOTE } from "./services/voice-engine.ts";
import { sweepVoiceEnvs } from "./services/voice-env.ts";
import { createSignIn } from "./sign-in.ts";
import { syncRuntimeSkills } from "./skills/runtimes.ts";
import { skillsFor } from "./skills/skills.ts";
import { createStorage, type StorageOptions } from "./storage.ts";
import { createStorageItems } from "./storage-items.ts";
import { createOldFiles, UPLOAD_AGEING_OFF } from "./storage-old.ts";
import { createTelemetry } from "./telemetry.ts";
import { countUsage } from "./telemetry-counts.ts";
import { type TelemetrySink, telemetrySink } from "./telemetry-sink.ts";
import { createTerminals } from "./terminal/terminals.ts";
import { asanaTools } from "./tools/asana.ts";
import { channelSetupTools } from "./tools/channel-setup.ts";
import { bookingTools } from "./tools/contact-booking.ts";
import { projectReadingTools } from "./tools/contact-project-reading.ts";
import { scratchRoot } from "./tools/folders.ts";
import { googleTools } from "./tools/google.ts";
import { hatWriteTool } from "./tools/hat-write.ts";
import { imessageTools } from "./tools/imessage.ts";
import { toolMeaning } from "./tools/tool-meaning.ts";
import type { Tool } from "./tools/types.ts";
import { WEB_TOOLS } from "./tools/web.ts";
import { listenHooks } from "./transport/hooks.ts";
import { createUpdates, type Runner } from "./updates.ts";
import { createUsage, type UsageOptions } from "./usage.ts";

/** `apx mcp --run` (token in APX_RUN_TOKEN): how an external harness (Codex) reaches the tools of its run. */
const TERMINAL_MAIN = path.resolve(import.meta.dirname, "../../terminal/src/main.ts");

/** What tests swap: the model, harnesses, extra tools, channel adapters and the scheduler's clock. */
export type CoreOptions = {
  computer?: ComputerConfig;
  /** Asana transport; tests record REST requests without contacting an account. */
  asanaFetch?: typeof fetch;
  /** Publication transport; tests route authenticated requests to a stand-in or Firestore emulator. */
  publicArtifactFetch?: typeof fetch;
  /** Tests direct only the private phone directory to an isolated emulator. */
  phoneDirectoryFetch?: typeof fetch;
  /** Answers the extension catalog and extension downloads (a test's stand-in for the net). */
  extensionFetch?: typeof fetch;
  /** What asks an integration's remote server whether it takes the owner's account; tests pass a fake. */
  integrationFetch?: typeof fetch;
  /** Audio converter; tests avoid probing the host or downloading a program. */
  ffmpeg?: Parameters<typeof createServices>[0]["ffmpeg"];
  quiet?: boolean;
  llm?: Llm;
  discoveryWeb?: DiscoveryWeb;
  /** Where errands' places are searched; tests pass a fake instead of OpenStreetMap or Google. */
  carPlaces?: CarDeps["provider"];
  harnesses?: Partial<Record<HarnessId, Harness>>;
  /** The owner's other programs and their sessions on this computer. */
  outside?: Outside;
  /** Tests add tools of their own next to the built-in ones. */
  extraTools?: Tool[];
  fileReader?: import("./services/file-reader.ts").FileReaderOptions;
  /** Channel adapters by type; tests use a fake one instead of Telegram. */
  channelAdapters?: Record<string, AdapterFactory>;
  /** The tailscale CLI and ngrok behind the public address for webhooks; tests pass fakes. */
  tailscale?: TailscaleRun;
  ngrok?: NgrokStart;
  /** Waits before a channel that failed to start tries again; tests shorten them. */
  channelRetryMs?: readonly number[];
  /** How long a room waits for one person's quick messages to settle (tests shorten it). */
  roomBurstMs?: number;
  /** The clock rooms wait on: the burst and each person's pause (tests move it). */
  roomTimers?: RunTimers;
  /** When a question waiting in the app follows the owner to their channel (tests move it). */
  followUpTimers?: RunTimers;
  /** How long a supervised contact's quick messages may keep coming before their draft (tests shorten it). */
  suggestBurstMs?: number;
  /** The clock that wait runs on (tests move it). */
  suggestTimers?: RunTimers;
  /** How long a turn waits for the owner's answer before it ends and the input stays open (tests shorten it). */
  inputWaits?: InputWaits;
  inputTimers?: RunTimers;
  /** How long an outside engine may go without an event before its turn ends (tests shorten it). */
  engineIdleMs?: number;
  /** How long a turn on our own loop may go without progress before it ends (tests shorten it). */
  turnIdleMs?: number;
  /** The most a delegated run may work in all (tests shorten it). */
  a2aCapMs?: number;
  runTimers?: RunTimers;
  /** How long answers of teammates asked together wait for each other is timed by these (tests). */
  fanoutTimers?: RunTimers;
  /** When a changed project folder is read again is timed by these (tests). */
  projectWatchTimers?: RunTimers;
  /** Whether the Mac slept since a moment (tests decide); by default the core watches its own timers. */
  sleptSince?: (since: number) => boolean;
  /** How the core holds the Mac awake (tests count it); by default `caffeinate` on macOS. */
  keepAwake?: Parameters<typeof keepAwake>[0]["spawn"];
  /** The scheduler's clock; tests move it to make routines due. */
  clock?: () => Date;
  /** How long a finished turn's chat may stay unread before the tray notices it (tests shorten it). */
  unseenAfterMs?: number;
  /** Finder and the trash; tests record the calls instead. */
  desktop?: DesktopOps;
  /** How a turn gets the owner's Chrome when it is closed; tests pass their own instead of starting a browser. */
  ownersChrome?: OwnersChrome;
  desktopInstaller?: DesktopInstaller;
  /** Where the desktop app is looked for, where its data goes and how it opens; the e2e sandbox keeps all three. */
  desktopApp?: Pick<DesktopInstallOptions, "userHome" | "env" | "session" | "candidates" | "run">;
  /** Messages on this Mac (by default only on macOS); tests pass their own, null for none. */
  imessage?: IMessageOps | null;
  /** Runs the update's commands (git, pnpm); tests answer them. */
  updateRunner?: Runner;
  /** Where telemetry goes instead of config.telemetry's sink (tests record it). */
  telemetrySink?: TelemetrySink;
  /** Closes the core and asks its supervisor to start it again (after an update). */
  restart?: () => void;
  /** What each release changed, instead of this APX's own (release-notes.ts); tests stand in a release. */
  releases?: ReleaseSource;
  /** The Linux VM's memory and disk for system.usage; none until a VM is set up. */
  vmUsage?: UsageOptions["vm"];
  /** The free and total bytes of the disk holding the home (tests stand in a full one). */
  storageDisk?: StorageOptions["disk"];
  /** Reads a project folder at start (by default in a worker thread); tests hold one or answer it. */
  projectRead?: ReadProjectFiles;
};

/** This APX's release, when known: its notes' version, else a packaged build's own; a dev checkout has none. */
function versionOf(releases: ReleaseSource | undefined, identity: Identity): { version?: string } {
  let v: string | undefined;
  try {
    v = releases?.version();
  } catch {}
  v ??= identity.version !== "0.0.0" ? identity.version : undefined;
  return v ? { version: v } : {};
}

export async function createCore(config: CoreConfig, opts: CoreOptions = {}) {
  const log = createLog("core", opts.quiet, opts.quiet ? undefined : coreLogSink(config.home));
  const identity = readIdentity(config.home);
  const db = openDb(config.home);
  const checkpointer = startCheckpointer(db, config.home);
  const bus = createBus();
  const storage = createStorage({
    home: config.home,
    onChange: () => bus.emit({ type: "storage.changed" }),
    ...(opts.storageDisk ? { disk: opts.storageDisk } : {}),
  });
  // The engine exists by the time a command ends.
  const terminals = createTerminals({ bus, commandEnded: (e) => wakeAfterCommand(store, engine.admit, e) });
  const store = createStore(db, bus, opts.inputTimers?.now);
  store.taskStages.fromPlans();
  // What the chats' history keeps is trimmed on the office clock and by `apx doctor --fix` (storage.compact).
  const retention = createRetention({ store, db });
  // Old command output and compaction copies are removed on the office clock.
  const diskUpkeep = createDiskUpkeep({
    home: config.home,
    log,
    mediaKept: (id) => store.media.get(id) !== undefined,
    changed: () => storage.changed(),
  });
  bus.on((e) => {
    if (e.type === "thread.deleted") void diskUpkeep.mediaDeleted().catch(() => {});
  });
  // The owner's cleanup by age, and once a day the same for received files nothing holds past 90 days.
  const oldFiles = createOldFiles({
    home: config.home,
    store: store.mediaAging,
    log,
    changed: () => {
      storage.changed();
      void diskUpkeep.mediaDeleted().catch(() => {});
    },
    auto: {
      on: () => store.settings.get(UPLOAD_AGEING_OFF) !== "1",
      set: (on) => store.settings.set(UPLOAD_AGEING_OFF, on ? "0" : "1"),
    },
  });
  // The chats' temp folders are emptied on the office clock, and a deleted chat's at once.
  const scratch = createScratchSweep({ root: scratchRoot(config.home), state: storeScratchState(store), log });
  bus.on((e) => {
    if (e.type === "thread.deleted") void scratch.deleted([e.thread_id, ...e.children]);
  });
  const secrets = createSecrets(config.home, config.secrets);
  // Who may sign in where with a stored secret: shared by the agents' tool and the method it calls.
  const signIn = createSignIn(secrets);
  retireConsult(store, db);
  settleContactRights(store);
  seed(store, config.agentName, config.superAgentAutonomy);
  const releases =
    opts.releases ?? (config.whatsNew ? localReleases(path.resolve(import.meta.dirname, "../../..")) : undefined);
  // The release this install was on before this start: news it already had are not told as new.
  const previousRelease = store.settings.get("release_seen");
  try {
    if (releases) announceRelease(store, releases);
  } catch (err) {
    log.warn({ err: errorMessage(err) }, "release notes not told");
  }
  store.idempotency.prune();
  store.nudges.prune();

  const broker = createNodeBroker();
  const push = createPush({ expoUrl: config.expoPushUrl, onError: (err) => log.warn({ err }, "push not delivered") });
  broker.onEvent((node, event) => {
    if (event.type !== "tabs.changed" || broker.withCap(BROWSER_CAP)?.session !== node.session) return;
    // A node's tabs are checked here, once: operators trust what the core pushes.
    const raw = (event.payload as { tabs?: unknown[] }).tabs ?? [];
    const tabs = raw.flatMap((t) => {
      const r = TabInfo.safeParse(t);
      return r.success ? [r.data] : [];
    });
    bus.emit({ type: "browser.tabs", tabs });
  });

  // The core's own browser when no desktop app lends one; its tabs reach the panel like the desktop's.
  const headless = config.headless
    ? createHeadlessBrowser({
        dir: path.join(config.home, "browser"),
        chrome: typeof config.headless === "string" ? config.headless : undefined,
        blockedPorts: () => appPorts(listening, config.allowedOrigins),
        onChange: (tabs) => {
          if (!broker.withCap(BROWSER_CAP)) bus.emit({ type: "browser.tabs", tabs });
        },
      })
    : undefined;
  // A widget in edit mode runs in a page of that same browser, apart from its tabs.
  const widgetPages = headless?.available() ? createWidgetPages(() => headless.pageCdp()) : undefined;

  let selfUrl = "";
  const localApps = createLocalModels({
    store,
    apps: config.localModels,
    onChange: () => bus.emit({ type: "models.changed" }),
  });
  const providers = providerRegistry(store, config.providers, localApps);
  const chatgpt = createChatgptLogin({ secrets });
  const signIns = { [OAUTH_CHATGPT]: chatgpt };
  const refusedKeys = createRefusedKeys({
    current: (id) => secrets.resolve(providers.all().find((p) => p.id === id)?.key),
    onChange: () => bus.emit({ type: "models.changed" }),
  });
  const llm =
    opts.llm ??
    createLlm({
      providers: providers.active,
      secrets,
      firstByteMs: (p, single) => firstByteBudget(p, single, config.llmTimeoutMs),
      keys: refusedKeys,
      ...(config.llmRetryMs ? { retryDelayMs: config.llmRetryMs } : {}),
      media: (id) => mediaData(store, id),
      signIns,
    });
  // Bound once the services exist: what the engines' check finds about Codex decides its image service.
  let codexSeen: ((codex: CliStatus) => void) | undefined;
  const outside =
    opts.outside ??
    createOutside({ homes: config.native, home: config.home, acp: () => acpAgents(store), binary: which });
  const harnesses = createHarnesses({
    store,
    llm,
    outside,
    onDetected: ({ codex }) => codexSeen?.(codex),
    home: config.home,
    stepPatienceMs: config.stepPatienceMs,
    mcpProxy: () => ({
      command: process.execPath,
      args: [TERMINAL_MAIN, "mcp", "--run"],
      env: {
        APX_URL: selfUrl,
        ...(config.token ? { APX_TOKEN: config.token } : {}),
        // Each harness session starts this CLI: with the core's compile cache it skips stripping TypeScript again.
        ...(process.env.NODE_COMPILE_CACHE ? { NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE } : {}),
        ...nodeChildEnv(),
      },
    }),
    ...(opts.harnesses ? { overrides: opts.harnesses } : {}),
  });
  const catalog = createCatalog({
    store,
    secrets,
    providers: providers.active,
    home: config.home,
    signIns,
    discover: localApps.discover,
  });
  const engineIds = knownEngines(store, providers);
  // Live: an ACP agent or a provider added later is recognized without a restart.
  const projectReader = opts.projectRead ? undefined : createProjectReader();
  // Folders are read after the core listens (load below): one macOS privacy prompt must not keep it from starting.
  const apc = createApcSync({
    store,
    log,
    home: config.home,
    engines: { has: (id) => engineIds.harness.has(id) || providers.has(id) },
    read: opts.projectRead ?? projectReader?.read,
    ...(opts.runTimers ? { timers: opts.runTimers } : {}),
    ...(opts.projectWatchTimers ? { watchTimers: opts.projectWatchTimers } : {}),
  });
  const agentMigration = createAgentMigration({
    store,
    home: config.home,
    apc,
    bindings: (project) => migrationBindings(store, mcp, secrets, project),
  });
  const allHats = createAllHats({ store, bus, home: config.home, log, asks: config.oneAgent });
  for (const recovery of agentMigration.recoverInterrupted())
    if (recovery.state === "needs_recovery") log.warn({ migration: recovery.id }, "project move needs recovery");
  // The port this core answers on: the configured one, or the one the OS gave (tests listen on 0).
  let listening = config.port || 7440;
  const pages = createPageLinks({
    home: config.home,
    mode: () => accessOf({ APX_HOST: config.host, APX_PUBLIC_URL: config.publicUrl }),
    port: () => listening,
    tailscale: () => {
      if (opts.tailscale) return opts.tailscale;
      const bin = findTailscale();
      return bin ? tailscaleRunner(bin) : undefined;
    },
  });
  // What the core before this one left open to the owner's devices.
  void pages.closeAll();
  const imessage =
    opts.imessage === undefined
      ? process.platform === "darwin" && config.imessage
        ? systemIMessage()
        : undefined
      : (opts.imessage ?? undefined);
  const integrationsOff = mcpConfig(store);
  const google = createGoogle({
    store,
    secrets,
    log,
    endpoints: config.googleApi ? googleAt(config.googleApi) : GOOGLE,
    origin: () => `http://127.0.0.1:${listening}`,
    // An integration is off where the owner turned it off, and in a project that takes none of their globals.
    offIn: (project, id) => !integrationsOff.takesGlobals(project) || integrationsOff.offIn(project).includes(id),
    // A stand-in Google never takes APX's real client.
    builtin: clientFromPair(config.googleClient) ?? (config.googleApi ? undefined : apxGoogleClient()),
  });
  const cloudClient = accountClient(config.accountClient);
  const account = createAccount({
    secrets,
    client: cloudClient,
    google: clientFromPair(config.googleClient) ?? (config.googleApi ? undefined : apxGoogleClient()),
    origin: () => `http://127.0.0.1:${listening}`,
    onSignedIn: (profile) => {
      adoptAccountName(store, profile.name);
      countUsage(store, "signins");
    },
  });
  const publications = createPublicationService({
    account,
    store,
    home: config.home,
    onReceiptPersistenceError: () =>
      log.warn({}, "Public copy completed remotely, but its local receipt could not be saved"),
    fetch: opts.publicArtifactFetch,
  });
  const asana = createAsana({
    secrets,
    fetch: opts.asanaFetch,
    offIn: (project) => !integrationsOff.takesGlobals(project) || integrationsOff.offIn(project).includes("asana"),
  });
  const vmConfig =
    opts.computer && !opts.computer.managed ? opts.computer : managedVmConfig(store, config.home, opts.computer);
  const vm = createComputer(store, vmConfig);
  const vmLifecycle = vmConfig.lifecycle;
  // The agents' computer and the backups, deleted one by one from Settings › Storage (storage-items.ts).
  const storageItems = createStorageItems({
    home: config.home,
    changed: storage.changed,
    modelsInUse: () =>
      store.settings
        .read("services")
        .filter((s) => s.enabled && s.model)
        .map((s) => s.model as string),
    ...(vmLifecycle
      ? {
          computer: {
            limaHome: vmConfig.limaHome,
            instance: vmConfig.instance,
            phase: async () => (await vmLifecycle.status()).phase,
            remove: () => vmLifecycle.remove(),
            lastStop: () => store.settings.get("computer_last_stop"),
          },
        }
      : {}),
  });
  // A screen is held for one run: once the run is over, the screen is free for another agent.
  bus.on((e) => {
    if (e.type === "run.updated" && TERMINAL.has(e.run.state)) {
      vm.release(e.run.id);
      if (e.run.state === "canceled") vm.forgetWait(e.run.thread_id);
      else vm.afterTurn(e.run.thread_id, e.run.agent_id);
    }
  });
  const watchdog = computerWatchdog({
    store,
    vm,
    freeMemory: vm.freeMemory,
    cancel: (thread) => {
      engine.cancel(thread);
    },
    onError: (err) => log.warn({ err }, "computer watchdog check failed"),
  });
  // APX's own profiles, then the ones the owner installed (theirs win an id).
  const profileRoots: ProfileRoot[] = [
    { source: "apx", dir: path.resolve(import.meta.dirname, "../../../examples/profiles") },
    { source: "owner", dir: path.join(config.home, "profiles") },
  ];
  // APX's own templates, then the owner's v1 vault (read-only).
  const templateRoots: TemplateRoot[] = [
    { source: "apx", dir: path.resolve(import.meta.dirname, "../../../examples/agents") },
    { source: "v1", dir: path.join(config.v1.home, "agents") },
  ];
  const upkeep = createUpkeep({ store, llm, log });
  const hatWords = createHatWords({
    store,
    bus,
    log,
    asks: config.oneAgent,
    models: upkeep.auxModels,
    ask: upkeep.study,
  });
  const tools = builtinTools(
    store,
    config.home,
    () => listening,
    [
      ...imessageTools(imessage),
      ...googleTools(google),
      ...bookingTools(store, google),
      hatWriteTool(store),
      ...channelSetupTools(
        store,
        google,
        () => attentionOffers,
        (id) => canPublish(secrets.resolve(`secret://${channelSecret(id)}`)),
      ),
      ...projectReadingTools(store, google),
      ...asanaTools(asana, store),
      ...(opts.extraTools ?? []),
    ],
    config.runtimeSkills.homes,
    {
      profiles: profileRoots,
      templates: templateRoots,
      publications,
      variable: (name) =>
        systemSecretOwner(name, { providers: [], integrations: [] })
          ? []
          : secrets
              .list()
              .filter((s) => splitSecretName(s.name).name === name)
              .map((s) => s.name),
    },
    vm,
    signIn,
    opts.fileReader,
    outside,
  );
  // Tools reach the core through the router like any client, as the agent (owner-only methods refuse them).
  // The router exists only after the engine, hence the late binding.
  let routed: Dispatch | undefined;
  const internal = internalCaller(() => routed, log);
  // Every permission question about an agent, from tools, outside agents and the methods tools call.
  const permissions = createPermissions({ store, home: config.home });
  const call: ToolCall = (method, params, as) =>
    internal(
      method,
      params,
      {
        actor: as.owner ? "human" : "agent",
        sessionFollowup: as.sessionFollowup,
        asked: as.asked,
        agent: { id: as.run.agent_id, run_id: as.run.id, thread_id: as.run.thread_id, call_id: as.callId },
      },
      as.sessionFollowup &&
        as.run.thread_id === HOME_THREAD_ID &&
        params &&
        typeof params === "object" &&
        "thread" in params
        ? `continue-session:${String(params.thread)}`
        : `tool:${as.run.id}:${as.callId}:${randomUUID()}`,
    );
  const mcp = createMcp({
    store,
    secrets,
    log,
    workDir: path.join(scratchRoot(config.home), "mcp"),
    localPanel: () => (servedPanel(config) ? { host: config.host, port: listening } : undefined),
    origin: () => `http://127.0.0.1:${listening}`,
    files: (thread) => agentFiles(store, config.home, thread),
  });
  const { hooks, plugins, extensions } = extensionStack({
    store,
    secrets,
    bus,
    log,
    home: config.home,
    marketplaceIndex: config.marketplaceIndex,
    fetch: opts.extensionFetch,
    // The release this is (a dev checkout's package says 0.0.0: no version, nothing refused for it).
    ...versionOf(releases, identity),
  });
  const aside = createAside({ store, llm });
  const uvProgram = createUv({ dir: path.join(config.home, "bin"), log });
  const voiceEngine = createVoiceEngine({
    log,
    home: config.home,
    owner: () => ownerIdentity(store).name,
    quality: () => store.settings.read("voice").quality ?? "auto",
    uvProgram,
  });
  const serviceNow = opts.clock ? () => opts.clock?.().getTime() ?? Date.now() : Date.now;
  const services = createServices({
    now: serviceNow,
    voice: voiceEngine,
    ffmpeg: opts.ffmpeg,
    store,
    secrets,
    home: config.home,
    log,
    codexImages: createCodexImages({
      codexPath: () => which("codex"),
      signedIn: async () => (await harnesses.status()).some((e) => e.id === "codex" && e.logged_in),
      env: () => harnessEnv("codex"),
      workDir: path.join(config.home, "codex-images"),
    }),
  });
  // Codex on this machine draws with the owner's ChatGPT plan: kept first of the image services, as APX sets it.
  codexSeen = (codex) => {
    if (codex.installed && services.keepCodex(CODEX_IMAGES))
      log.info({ service: CODEX_IMAGES }, "Codex is here: it draws images first now");
  };
  const localModels = createModelInstaller({
    dir: path.join(config.home, "models"),
    onReady: (_id, file) => {
      useLocalModel(services, file, store.settings.get("owner_language") || "es");
      services.prepareAudio();
    },
  });
  services.prepareAudio();
  const localEmbeds = createLocalEmbeddings({
    url: config.ollamaUrl,
    onReady: (model) => useLocalEmbedder(services, config.ollamaUrl, model),
  });
  const memory = createMemoryIndex({ store, services, log });
  const memoryMaintenance = createMemoryMaintenance({ store, upkeep, call: internal, index: memory, log });
  const skills = createSkillPicker({ store, services, log });
  const toolMeaningIndex = toolMeaning(services, log);
  const attention = createAttention({
    store,
    bus,
    ...(opts.clock ? { now: opts.clock } : {}),
    ...(opts.unseenAfterMs !== undefined ? { unseenAfterMs: opts.unseenAfterMs } : {}),
  });
  const noticePush = createNoticePush({ store, bus, push });
  const alarms = createAlarms({ store, log, now: opts.clock });
  let hooksPort = config.hooksPort;
  const webhooks = createPublicTunnel({
    store,
    port: () => hooksPort,
    log,
    ...(opts.tailscale ? { tailscale: opts.tailscale } : {}),
    ...(opts.ngrok ? { ngrok: opts.ngrok } : {}),
  });
  // A graph's model step names one exact model of an active provider that has its key (or sign-in).
  const flowModel = (ref: string) => {
    const { engine: id, model, effort } = parseRef(ref);
    const provider = providers.active().find((p) => p.id === id);
    return Boolean(
      provider &&
        model &&
        !effort &&
        (provider.key === NO_KEY ||
          secrets.has(provider.key) ||
          Boolean((signIns as Record<string, SignIn | undefined>)[provider.key]?.has())),
    );
  };
  const flows = createFlows({
    store,
    dispatch: () => routed,
    log,
    llm,
    model: flowModel,
    cancelThread: (thread) => engine.cancel(thread),
    timers: opts.runTimers,
    clock: opts.clock,
    // A notify step's destination is its revision's: channel and person or room by id (flow-outward.ts).
    notifier: {
      send(node, text, flow) {
        const d = notifyDestination(store, node);
        if (!d) throw new Error("destination unavailable");
        const sent =
          "room" in d && d.room
            ? channels.postToRoom(d.channel.id, d.room.id, text)
            : channels.messageContact((d as { person: { id: string } }).person.id, text, {
                channel: d.channel.id,
                exact: true,
                flow,
              });
        return { outbox: sent.outbox };
      },
      // A channel that isn't running won't take it: no point waiting, it is withdrawn at once.
      settled: (outbox, ms) => {
        const item = store.channels.outbox.get(outbox);
        const running = channels.info().find((c) => c.id === item?.channel)?.status === "running";
        return running ? channels.settled(outbox, ms) : Promise.resolve({ state: item?.state ?? "failed" });
      },
      withdraw(outbox) {
        const item = store.channels.outbox.get(outbox);
        // Part of a long message already went out: that one is not taken back.
        if (!item || item.body.skip) return false;
        if (!store.channels.outbox.withdraw(outbox, "withdrawn: the channel was not running")) return false;
        if (item.message_id) store.messages.setDelivery(item.message_id, "failed");
        return true;
      },
    },
    outside: {
      secret: (ref, project) => secrets.resolveIn(ref, lineage(store.projects, project)) !== undefined,
      allowHttp: config.flowHttpAllow,
      home: config.home,
    },
    http: {
      policy: flowHttpPolicy(config.flowHttpAllow),
      secret: (ref, project) => secrets.resolveIn(ref, lineage(store.projects, project)),
    },
    home: config.home,
    tell: (event) => bus.emit(event),
  });
  const stopFlowEvents = bus.on((event) => {
    if (event.type === "run.updated" && event.run.ended_at) flows.kick();
  });
  const ownTools = createOwnTools({ store, flows, home: config.home });
  const attentionOffers = createAttentionOffers(store, mcp, ownTools);
  const publicCredentials = createPublicCredentials({ store, secrets, endpoints: flows.publicEndpoints });
  const grantedService: GrantedService = (project, grant) =>
    grant.service_id === OWN_SERVICE ? ownTools.granted(grant) : mcp.grantedTool(project, grant);
  const channels = createChannels({
    store,
    home: config.home,
    hookBase: webhooks.base,
    secrets,
    bus,
    log,
    factories: opts.channelAdapters ?? builtinFactories(config, store, log),
    ...(opts.channelRetryMs ? { retryMs: opts.channelRetryMs } : {}),
    call: internal,
    services,
    attention: attention.add,
    judge: upkeep.judge,
    see: upkeep.see,
    draft: createDrafter({
      store,
      llm,
      fallbackModels: upkeep.auxModels,
      lookup: { web: tools.filter((t) => WEB_TOOLS.has(t.name)), granted: grantedService },
    }).draft,
    dropUnanswered: () => engine.dropUnanswered(),
    ...(opts.clock ? { now: opts.clock } : {}),
    ...(opts.roomBurstMs !== undefined ? { roomBurstMs: opts.roomBurstMs } : {}),
    ...(opts.roomTimers ? { roomTimers: opts.roomTimers } : {}),
    ...(opts.followUpTimers ? { followUpTimers: opts.followUpTimers } : {}),
    ...(opts.suggestBurstMs !== undefined ? { suggestBurstMs: opts.suggestBurstMs } : {}),
    ...(opts.suggestTimers ? { suggestTimers: opts.suggestTimers } : {}),
  });
  const phoneLinks = createPhoneLinks({
    account,
    store,
    project: cloudClient?.phoneLink ? cloudClient.project : undefined,
    url: config.token ? config.publicUrl : undefined,
    now: serviceNow,
    send: opts.phoneDirectoryFetch ?? fetch,
  });
  const news = createNews({
    googlePhone: phoneLinks.available,
    store,
    llm,
    models: upkeep.voiceModels,
    notifyOwner: (body, threadId, messageId) => channels.notifyOwner(body, "notice", threadId, { messageId }),
    log,
    hermesHome: config.hermes,
    storeSize: () => storeSize(db),
    voiceMissing: () => native.missingParts(),
  });
  const sleep = opts.sleptSince ? undefined : sleepWatch(opts.runTimers);
  const engine = createEngine({
    contextWindow: llm.contextWindow,
    officeClock: opts.clock,
    sleptSince: opts.sleptSince ?? ((since) => sleep?.sleptSince(since) ?? false),
    vm,
    store,
    harnesses,
    tools,
    log,
    call,
    judge: upkeep.decide,
    permissions,
    home: config.home,
    skillApps: config.runtimeSkills.homes,
    apxPort: () => listening,
    memory,
    skills,
    compactLocal: (ref) => {
      const { engine, model } = parseRef(ref);
      const p = providers.active().find((item) => item.id === engine);
      return Boolean(model && p && localChat(p));
    },
    toolMeaning: toolMeaningIndex,
    profileRoots,
    build: { version: identity.version, code_sha: identity.code_sha },
    hooks,
    notifyOwner: (body, threadId, messageId) => channels.notifyOwner(body, "notice", threadId, { messageId }),
    ...(opts.inputWaits ? { inputWaits: opts.inputWaits } : {}),
    ...(opts.inputTimers ? { inputTimers: opts.inputTimers } : {}),
    ...(opts.engineIdleMs ? { engineIdleMs: opts.engineIdleMs } : {}),
    ...(opts.turnIdleMs ? { turnIdleMs: opts.turnIdleMs } : {}),
    ...(opts.a2aCapMs ? { a2aCapMs: opts.a2aCapMs } : {}),
    ...(opts.runTimers ? { runTimers: opts.runTimers } : {}),
    ...(opts.fanoutTimers ? { fanoutTimers: opts.fanoutTimers } : {}),
    mcpTools: mcp.toolsFor,
    mcpServers: mcp.serversFor,
    grantedService,
    hasCap: (cap) => Boolean(broker.withCap(cap)) || (cap === BROWSER_CAP && Boolean(headless?.available())),
    desktopLinked: () => Boolean(broker.withCap(BROWSER_CAP)),
    afterRun: (run, signal) => {
      upkeep.afterRun(run);
      memoryMaintenance.afterRun(run);
      channels.afterRun(run);
      scheduler.afterRun(run);
      scheduler.stalls.afterRun(run);
      afterWorkTurn(
        store,
        engine.admit,
        run,
        (task, sources, by) => taskAssets(store, config.home).write((_, share) => share(task, sources, by)),
        signal,
      );
      continuePlan(store, engine.admit, run);
      groups.afterRun(run);
    },
  });
  const native = createNativeVoice({ store, services, engine: voiceEngine });
  const voice = {
    ...createCallAudio({ store, home: config.home, log, native, engine: voiceEngine, services, now: serviceNow }),
    listen: (bytes: Buffer, mime: string, signal: AbortSignal) =>
      services.listen(bytes, mime, signal, native.voice().locale === "en-US" ? "en" : "es"),
    bossName: () => store.agents.list().find((a) => a.kind === "secretary")?.name ?? "",
    greetings: createGreetings({
      dir: path.join(config.home, "voice", "greetings"),
      index: (mode, locale) => callLineIndex(store, "hello", mode, locale),
      enabled: () => {
        const s = native.status();
        return s.calls && (s.call_engine === "services" || s.enabled);
      },
      voice: () => {
        const s = native.status();
        const v = native.voice();
        return {
          locale: v.locale,
          gender: v.gender,
          owner: callName(store),
          engine: s.call_engine === "services" ? "services" : "native",
          service: s.call_engine === "services" ? s.call_speech : undefined,
        };
      },
      record: async (text, v, signal) =>
        v.engine === "services"
          ? services.callSpeech(text, v.service, signal)
          : wavPcm((await voiceEngine.speak(text, `${v.locale}-${v.gender}`, signal)).bytes),
      log,
    }),
    engine: voiceEngine,
    native,
    calls: createCalls({
      store,
      bus,
      admit: engine.admit,
      respond: engine.respond,
      log,
      llm,
      // The owner's pick for calls, else their main model; the agent called keeps its own for the work.
      models: () => {
        const m = native.callModel();
        return m ? [m] : upkeep.agentModels();
      },
    }),
  };
  voice.calls.sweep();
  try {
    native.boot();
  } catch (err) {
    log.warn({ err: errorMessage(err, 300) }, "APX's voice did not start");
  }
  const groups = createGroups({
    store,
    admit: engine.admit,
    judge: upkeep.judge,
    agentModels: upkeep.agentModels,
    auxModels: () => upkeep.auxModels(),
  });
  const changedInputTasks = new Set<string>();
  const stopTaskInputUpdates = bus.on((event) => {
    const task =
      event.type === "task.updated" ? event.task.id : event.type === "task.deleted" ? event.task_id : undefined;
    if (!task || changedInputTasks.has(task)) return;
    changedInputTasks.add(task);
    // A task event can be emitted inside a transaction that has not committed yet.
    queueMicrotask(() => {
      if (!changedInputTasks.delete(task)) return;
      try {
        engine.retireTaskInputs(task);
      } catch (err) {
        log.warn({ task, err: errorMessage(err) }, "could not retire stale task inputs");
      }
    });
  });
  // The Mac stays awake while APX works for the owner: a turn, a command, or a computer coming up (engine/awake.ts).
  const awake = keepAwake({
    busy: () =>
      store.runs.interrupted().some((r) => r.state === "working") || store.jobs.running().length > 0 || vm.starting(),
    enabled: () => store.settings.read("desktop").keep_awake,
    // A test's stand-in for caffeinate holds on any system, so the wiring is tested off macOS too.
    ...(opts.keepAwake ? { spawn: opts.keepAwake, platform: "darwin" as const } : {}),
  });
  bus.on((e) => {
    if (e.type === "run.updated" || e.type === "job.updated" || e.type === "computer.progress") awake.update();
  });
  // A computer's start and end come with no event of their own here: looked at now and then too.
  const awakeTick = setInterval(() => awake.update(), 30_000);
  awakeTick.unref();
  // The agent that started the computer and ended its turn hears once it is up, or why not (environments/ready.ts).
  vm.onReady(
    (e) => {
      engine.admit({
        thread_id: e.thread,
        agent_id: e.agent,
        trigger: "system",
        origin: { kind: "computer_ready", ready: e.ready, ...(e.error ? { error: e.error } : {}) },
        text: "",
      });
    },
    (thread, stage) => bus.emit({ type: "computer.progress", thread_id: thread, stage }),
  );
  const stopAgentReviews = watchAgentReviews(store, bus, (error) =>
    log.warn({ err: errorMessage(error) }, "agent review scan failed"),
  );
  const contextual = contextualServices({
    store,
    web: opts.discoveryWeb,
    llm,
    models: () => upkeep.auxModels(),
    ...(opts.clock ? { now: opts.clock } : {}),
    onEnabled: () => void news.offer(RESEARCH_FROM_CHAT_NEWS.id).catch(() => {}),
    notifyOwner: (body, threadId, messageId) => channels.notifyOwner(body, "notice", threadId, { messageId }),
  });
  const car = createCar({
    store,
    bus,
    secrets,
    ...(opts.clock ? { now: opts.clock } : {}),
    ...(opts.carPlaces ? { provider: opts.carPlaces } : {}),
    onError: (err) => log.warn({ err: errorMessage(err) }, "place search failed"),
    tellOwner: (alert, lang) =>
      void channels.notifyOwner(
        carPresentation(alert, {
          text: chatText(alert, lang),
          label: (a) => actionLabel(a, lang),
          actions: CHAT_ACTIONS,
        }),
        "notice",
      ),
  });
  const extensionEvents = createExtensionEvents({
    store,
    extensions,
    mcp,
    internal,
    ...(opts.clock ? { now: opts.clock } : {}),
  });
  const scheduler = officeScheduler({
    store,
    admit: (a) => engine.admit(a),
    attention,
    notifyOwner: (body, threadId) => channels.notifyOwner(body, "notice", threadId, { context: "nudge" }),
    tellHome: (body, threadId, messageId) => channels.notifyOwner(body, "notice", threadId, { messageId }),
    thaw: (task) => void engine.thawTask(task, true),
    endTask: (task) => {
      engine.thawTask(task, true);
      for (const chat of store.threads.byTask(task)) engine.cancel(chat.id);
    },
    openHeld: () => channels.openHeld((a) => engine.admit(a)),
    flowTick: (at) => flows.tick(at),
    checks: (remind) => [
      { id: "extension-events", everyMs: 15000, run: () => extensionEvents.tick() },
      ...contextual.checks,
      car.check,
      storage.check,
      retention.check,
      allHats.check,
      hatWords.check,
      {
        id: "deleted-tasks",
        everyMs: PURGE_EVERY_MS,
        run: (at) => purgeDeletedTasks(store, config.home, at, vm.beforeDelete).then(() => undefined),
      },
      diskUpkeep.check,
      oldFiles.check,
      scratch.check,
      localApps.check,
      calendarReminders({
        store,
        source: {
          readable: () => google.usable("google-calendar", undefined),
          between: async (from, to) =>
            // The lead can be days: enough events that a busy week is not cut short.
            (await calendarApi(google).list({ from, to, max: 250, calendar: "primary" })).events,
        },
        remind,
      }),
      emailHomeCheck({ store, admit: (a) => engine.admit(a) }),
      mailCheck({
        store,
        admit: (a) => engine.admit(a),
        // The inbox is read only with the owner's own Google client: APX's can only send.
        source: {
          readable: () => google.usable("gmail", undefined) && google.full("gmail"),
          historyId: () => gmailApi(google).historyId(),
          arrived: (from) => gmailApi(google).arrived(from),
        },
      }),
    ],
    log,
    ...(opts.clock ? { now: opts.clock } : {}),
  });

  const updates = createUpdates({
    root: path.resolve(import.meta.dirname, "../../.."),
    log,
    enabled: config.updates !== "off",
    stateFile: path.join(config.home, "update-coordination.json"),
    byApp: config.updates === "app",
    supervised: config.supervised,
    version: identity.version,
    app: config.app,
    feed: config.releases,
    ...(opts.updateRunner ? { run: opts.updateRunner } : {}),
    ...(opts.restart ? { restart: opts.restart } : {}),
  });

  const telemetry = createTelemetry({
    home: config.home,
    store,
    log,
    // A checkout's package.json holds a placeholder: its commit tells one checkout from another.
    version: identity.version === "0.0.0" ? `0.0.0+${identity.code_sha.slice(0, 12)}` : identity.version,
    channel: telemetryChannel(config),
    sink: opts.telemetrySink ?? (config.telemetry ? telemetrySink(config.telemetry) : undefined),
  });

  const desktopInstaller =
    opts.desktopInstaller ??
    createDesktopInstaller({
      platform: process.platform,
      arch: process.arch,
      userHome: os.homedir(),
      env: { ...process.env },
      feed: config.releases ?? "off",
      session: () => desktopSessionEnv(process.platform, { ...process.env }),
      ...opts.desktopApp,
      target: () => prepareLocalTarget({ home: config.home, port: listening, home_id: identity.home_id }, config.token),
    } satisfies DesktopInstallOptions);

  const dispatch = createRouter(
    coreHandlers({
      ...(opts.clock ? { clock: opts.clock } : {}),
      extensionEvents,
      account,
      phoneLinks,
      publications,
      activityReview: contextual.activityReview,
      discovery: contextual.discovery,
      car,
      vm,
      internal,
      permissions,
      addresses: () => reachableAt(config.host, listening, config.publicUrl),
      terminals,
      webhooks,
      publicCredentials,
      flows,
      ownTools,
      attentionOffers,
      flowModel,
      integrationFetch: opts.integrationFetch,
      access: createAccess({
        home: config.home,
        running: { host: config.host, publicUrl: config.publicUrl, token: config.token },
        port: () => listening,
        addresses: () => reachableAt(config.host, listening, config.publicUrl),
        // Only a supervisor brings a stopped core back.
        restart: config.supervised ? opts.restart : undefined,
      }),
      pages,
      store,
      log,
      identity,
      broker,
      headless,
      widgetPages,
      bus,
      llmLabel: () => llm.label(),
      engine,
      upkeep,
      aside,
      groups,
      memory,
      memoryMaintenance,
      channels,
      services,
      scheduler,
      alarms,
      clock: opts.clock,
      nudges: scheduler.nudges,
      extensions,
      mcp,
      google,
      asana,
      providers,
      secrets,
      signIn,
      chatgpt: { login: chatgpt, v1Home: config.v1.home },
      refusedKeys,
      localModels,
      localEmbeds,
      voice,
      app: {
        harnesses,
        v1: config.v1,
        catalog,
        apc,
        engines: engineIds,
        home: config.home,
        imessage: imessage !== undefined,
      },
      apc,
      agentMigration,
      allHats,
      engines: engineIds,
      tools,
      desktop: opts.desktop ?? systemDesktop,
      ownersChrome: opts.ownersChrome ?? { open: () => openOwnersChrome({ browsers: config.chromeHost }) },
      desktopInstaller,
      native: config.native,
      outside,
      runtimeHomes: config.runtimeSkills.homes,
      updates,
      telemetry,
      news,
      usage: createUsage({ home: config.home, storage, vm: opts.vmUsage ?? (() => vm.monitored()) }),
      storage: {
        ...storage,
        items: storageItems,
        old: oldFiles,
        compact: async () => {
          const backups = path.join(config.home, "backups");
          fs.mkdirSync(backups, { recursive: true });
          const free = (await storage.disk()).free_bytes;
          const r = retention.compactNow(free, path.join(backups, compactBackupName(new Date())));
          storage.changed();
          return r;
        },
      },
      panel: () => panelEntry(servedPanel(config)),
      profileRoots,
      templateRoots,
    }),
    store.idempotency,
  );
  routed = dispatch;
  const cleanup = cleanUpCapturedNotes(store);
  if (cleanup) log.info(cleanup, "captured memory cleanup: retired noisy automatic notes");
  const v1Marked = markV1Notes(store, config.v1.home);
  if (v1Marked?.marked) log.info(v1Marked, "memory: marked the notes brought over from APX v1");
  memoryMaintenance.start();

  const transport = await listen(config, { dispatch, store, log, identity, broker, bus, vm, voice });
  listening = transport.port;
  // Agents' shells and harnesses reach this core with `apx`, whatever the owner's PATH holds.
  try {
    useApxCommand(writeApxCommand(config.home, listening, thisRunner()));
    useUsualDirs(config.supervised);
  } catch (err) {
    log.warn({ err: errorMessage(err) }, "apx command not written");
  }
  try {
    installChromeHost({ home: config.home, port: listening, runner: thisRunner(), browsers: config.chromeHost });
  } catch (err) {
    log.warn({ err: errorMessage(err) }, "Chrome extension host not registered");
  }
  const url = transport.url;
  selfUrl = url;
  void apc.load().catch((err) => log.warn({ err: errorMessage(err) }, "projects not read"));
  engine.start();
  const nativeRoutes = nativePublicRoutes({ store, deliver: channels.webhook });
  const publishedRoutes = publishedPublicRoutes(store);
  const flowRoutes = publicCredentials.protect(flows.routes);
  const flowTestRoutes = flows.tests.routes(publicCredentials);
  const hookListener = await listenHooks({
    port: config.hooksPort,
    routes: (pathname) =>
      nativeRoutes(pathname) ?? publishedRoutes(pathname) ?? flowRoutes(pathname) ?? flowTestRoutes(pathname),
    log,
  });
  hooksPort = hookListener.port;
  // Not awaited: ngrok may take 15 s, and a channel reads its public address when it needs it (hookBase).
  void webhooks.start();
  await channels.start();
  // After the channels: the message goes out on one (it waits in the outbox until that one is up).
  if (config.news)
    void news
      .atBoot(previousRelease)
      .catch((err) => log.warn({ err: errorMessage(err, 200) }, "release news not told; the next start tries again"));
  scheduler.start();
  alarms.tick();
  flows.kick();
  updates.start();
  telemetry.start();
  // The core that looks after this machine's voice removes the voice environments nothing uses (DECISIONS.md#d-290).
  if (config.voice.auto) {
    void sweepVoiceEnvs({
      home: config.home,
      log,
      scripts: [ENGINE, REMOTE, PORTABLE, PORTABLE_MOUTH, PORTABLE_EARS],
    }).catch((err) => log.warn({ err: errorMessage(err) }, "voice environments not swept"));
  }
  const idleTrim = createIdleTrim();
  idleTrim.start();
  // The owner's skills get their vectors now, so the first message does not wait for them.
  skills.warm(skillsFor(store, { home: config.home, apps: config.runtimeSkills.homes }, undefined));
  if (config.runtimeSkills.auto) {
    keepRuntimeSkills(config.runtimeSkills.homes, log);
    // A core that looks after this machine's agent CLIs asks them once now, so a signed-in Codex can draw at once.
    void harnesses.status().catch(() => {});
  }
  log.info({ url, code_sha: identity.code_sha, home: config.home, llm: llm.label() }, "apx core listening");

  return {
    url,
    identity,
    dispatch,
    broker,
    store,
    bus,
    engine,
    harnesses,
    secrets,
    channels,
    scheduler,
    flows,
    telemetry,
    computer: vm,
    voice,
    async close() {
      stopAgentReviews();
      stopTaskInputUpdates();
      changedInputTasks.clear();
      awake.close();
      sleep?.close();
      clearInterval(awakeTick);
      await watchdog.stop();
      await vm.close();
      await desktopInstaller.close();
      useApxCommand(undefined);
      idleTrim.stop();
      terminals.closeAll();
      updates.stop();
      telemetry.stop();
      chatgpt.stop();
      localModels.cancel();
      voice.engine.close();
      voice.remote.close();
      voice.native.close();
      await widgetPages?.closeAll().catch(() => {});
      headless?.close();
      scheduler.stop();
      await extensionEvents.close();
      await contextual.close();
      stopFlowEvents();
      await flows.close();
      await news.stop();
      attention.stop();
      noticePush.stop();
      alarms.stop();
      plugins.close();
      await channels.stop();
      webhooks.close();
      await hookListener.close();
      await engine.stop();
      aside.stop();
      await upkeep.stop();
      await allHats.close();
      hatWords.close();
      await memoryMaintenance.stop();
      await memory.stop();
      services.close();
      await mcp.close();
      apc.close();
      projectReader?.close();
      await transport.close();
      await checkpointer.close();
      db.close();
    },
  };
}

/** Other agent apps get this version's skills for APX; a folder APX cannot write is only logged. */
function keepRuntimeSkills(homes: Parameters<typeof syncRuntimeSkills>[0], log: Log): void {
  setImmediate(() => {
    try {
      const changed = syncRuntimeSkills(homes).steps.filter(
        (s) => s.action !== "unchanged" && s.action !== "skip-link",
      );
      if (changed.length)
        log.info(
          { skills: changed.map((s) => `${s.runtime.id}:${s.name}:${s.action}`) },
          "skills for other agent apps updated",
        );
    } catch (err) {
      log.warn({ err: errorMessage(err) }, "could not update the skills for other agent apps");
    }
  });
}

/** Where this APX came from, for telemetry: the desktop app's core, an install.sh/ps1 bundle, or a git checkout. */
function telemetryChannel(config: CoreConfig): "source" | "bundle" | "app" | "other" {
  if (config.updates === "app") return "app";
  if (config.app) return "bundle";
  return fs.existsSync(path.resolve(import.meta.dirname, "../../../.git")) ? "source" : "other";
}
