// Pieces of the composition root, split out of createCore so each step reads on its own (rule 16).
// Still wiring only: no logic beyond passing dependencies along.

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { BROWSER_CAP } from "@apx/protocol";
import { loopbackHost } from "@apx/protocol/browser-urls";
import type { AttentionOffers } from "./attention-offers.ts";
import type { Bus } from "./bus.ts";
import { storedSignIn } from "./channels/stored-sign-in.ts";
import type { CoreConfig } from "./config.ts";
import { MARKETPLACE_INDEX } from "./config.ts";
import { nativeApproval } from "./domain/approvals.ts";
import { lineage } from "./domain/projects.ts";
import type { Store } from "./domain/store.ts";
import { type Added, tellAdded } from "./engine/added.ts";
import { audienceOf, sealedSites } from "./engine/audience.ts";
import { type Connected, wakeAfterConnect, wakeAfterHat } from "./engine/connect-wake.ts";
import { createHooks } from "./engine/hooks.ts";
import type { Permissions } from "./engine/permissions.ts";
import { applyProfile, listProfiles, type ProfileRoot } from "./engine/profiles.ts";
import type { Upkeep } from "./engine/upkeep.ts";
import type { Computer } from "./environments/computer.ts";
import { errorMessage } from "./errors.ts";
import { createCatalog, shippedCatalog } from "./extensions/catalog.ts";
import { createCatalogs } from "./extensions/catalogs.ts";
import type { ExtensionEvents } from "./extensions/events.ts";
import { createExtensions } from "./extensions/extensions.ts";
import { createPlugins } from "./extensions/plugins.ts";
import { acpAgents, acpEngine } from "./harness/acp/agents.ts";
import type { Identity } from "./identity.ts";
import type { Asana } from "./integrations/asana.ts";
import { isGoogleId } from "./integrations/catalog.ts";
import type { Google } from "./integrations/google.ts";
import type { Log } from "./log.ts";
import { refProblem } from "./models/choice.ts";
import type { NodeBroker } from "./nodes/broker.ts";
import type { HeadlessBrowser } from "./nodes/headless-browser.ts";
import type { WidgetPages } from "./nodes/widget-pages.ts";
import type { Outside } from "./outside/index.ts";
import type { OwnTools } from "./own-tools.ts";
import { findProgram } from "./programs.ts";
import { accessHandlers } from "./rpc/access.ts";
import { accountHandlers } from "./rpc/account.ts";
import { activityReviewHandlers } from "./rpc/activity-review.ts";
import { agentMigrationHandlers } from "./rpc/agent-migration.ts";
import { agentHandlers } from "./rpc/agents.ts";
import { alarmHandlers } from "./rpc/alarms.ts";
import { appHandlers } from "./rpc/app.ts";
import { asanaHandlers } from "./rpc/asana.ts";
import { attentionHandlers } from "./rpc/attention.ts";
import { autoDecisionHandlers } from "./rpc/auto-decisions.ts";
import { bookingHandlers } from "./rpc/bookings.ts";
import { browserHandlers, type OwnersChrome } from "./rpc/browser.ts";
import { browserEnterHandlers } from "./rpc/browser-enter.ts";
import { callHandlers } from "./rpc/calls.ts";
import { carHandlers } from "./rpc/car.ts";
import { channelSetupHandlers } from "./rpc/channel-setup.ts";
import { channelHandlers } from "./rpc/channels.ts";
import { clientHandlers } from "./rpc/clients.ts";
import { composerHandlers } from "./rpc/composer.ts";
import { computerHandlers } from "./rpc/computer.ts";
import { contactSourceHandlers } from "./rpc/contact-sources.ts";
import type { CallContext } from "./rpc/context.ts";
import { continuationHandlers } from "./rpc/continuations.ts";
import { desktopInstallHandlers } from "./rpc/desktop-install.ts";
import { deviceHandlers } from "./rpc/devices.ts";
import { discoveryHandlers } from "./rpc/discovery.ts";
import { emailSignatureHandlers } from "./rpc/email-signatures.ts";
import { embeddingHandlers } from "./rpc/embeddings.ts";
import { environmentHandlers } from "./rpc/environments.ts";
import { extensionEventHandlers } from "./rpc/extension-events.ts";
import { extensionHandlers } from "./rpc/extensions.ts";
import { fileHandlers } from "./rpc/files.ts";
import { flowHandlers } from "./rpc/flows.ts";
import { gitHandlers } from "./rpc/git.ts";
import { hermesHandlers } from "./rpc/hermes.ts";
import { instanceHandlers } from "./rpc/instance.ts";
import { integrationHandlers } from "./rpc/integrations.ts";
import type { InternalCall } from "./rpc/internal.ts";
import { jobHandlers } from "./rpc/jobs.ts";
import { mailHandlers } from "./rpc/mail.ts";
import { mcpHandlers } from "./rpc/mcp.ts";
import { mediaHandlers } from "./rpc/media.ts";
import { memoryHandlers } from "./rpc/memory.ts";
import { myHatsHandlers } from "./rpc/my-hats.ts";
import { noticeHandlers } from "./rpc/notices.ts";
import { notificationHandlers } from "./rpc/notifications.ts";
import { offerHandlers } from "./rpc/offers.ts";
import { ownToolHandlers } from "./rpc/own-tools.ts";
import { panelModeHandlers } from "./rpc/panel-mode.ts";
import { phoneHandlers } from "./rpc/phone.ts";
import { phoneLinkHandlers } from "./rpc/phone-links.ts";
import { projectHatsHandlers } from "./rpc/project-hats.ts";
import { providerHandlers } from "./rpc/providers.ts";
import { publicArtifactHandlers } from "./rpc/public-artifacts.ts";
import { resourceHandlers } from "./rpc/resources.ts";
import type { Dispatch } from "./rpc/router.ts";
import { routineHandlers } from "./rpc/routines.ts";
import { runHandlers } from "./rpc/runs.ts";
import { sessionHandlers } from "./rpc/sessions.ts";
import { setupHandlers } from "./rpc/setup.ts";
import { prepareHandlers } from "./rpc/setup-prepare.ts";
import { signInCardHandlers } from "./rpc/sign-in-card.ts";
import { artifactHandlers } from "./rpc/surfaces.ts";
import {
  newsHandlers,
  storageHandlers,
  systemHandlers,
  telemetryHandlers,
  updateHandlers,
  usageHandlers,
} from "./rpc/system.ts";
import { taskAnswerHandlers } from "./rpc/task-answer.ts";
import { taskHoldHandlers } from "./rpc/task-hold.ts";
import { taskStageHandlers } from "./rpc/task-stages.ts";
import { taskToChatHandlers } from "./rpc/task-to-chat.ts";
import { taskWorkHandlers } from "./rpc/task-work-log.ts";
import { taskHandlers } from "./rpc/tasks.ts";
import { teamHandlers } from "./rpc/team.ts";
import { terminalHandlers } from "./rpc/terminal.ts";
import { threadAdminHandlers } from "./rpc/thread-admin.ts";
import { threadHandlers } from "./rpc/threads.ts";
import { transcriptionHandlers } from "./rpc/transcription.ts";
import { webhookHandlers } from "./rpc/webhooks.ts";
import { workflowHandlers } from "./rpc/workflows.ts";
import type { Secrets } from "./secrets.ts";
import type { SignIn } from "./sign-in.ts";
import { runGit } from "./skills/import.ts";
import type { RuntimeHomes } from "./skills/runtimes.ts";
import { storedPublicPages } from "./surface-pages.ts";
import type { Telemetry } from "./telemetry.ts";
import { agentSetTools } from "./tools/agent-set.ts";
import { agentTools } from "./tools/agents.ts";
import { alarmTools } from "./tools/alarms.ts";
import { browserTools } from "./tools/browser.ts";
import { chatTools } from "./tools/chats.ts";
import { computerTools } from "./tools/computer.ts";
import { connectionTools } from "./tools/connections.ts";
import { contactTools } from "./tools/contact.ts";
import { continuationTools } from "./tools/continuations.ts";
import { directoryTools } from "./tools/directory.ts";
import { externalSessionTools } from "./tools/external-sessions.ts";
import { fileTools } from "./tools/files.ts";
import { flowTools } from "./tools/flow-tool.ts";
import { limitTools } from "./tools/limits.ts";
import { mediaTools } from "./tools/media.ts";
import { memoryTools } from "./tools/memory.ts";
import { messageTools } from "./tools/message.ts";
import { ownerTools } from "./tools/owner.ts";
import { phoneTools } from "./tools/phone.ts";
import { planTools } from "./tools/plan.ts";
import { planUsageTools } from "./tools/plan-usage.ts";
import { requestTools } from "./tools/requests.ts";
import { routineTools } from "./tools/routines.ts";
import { settingsTools } from "./tools/settings.ts";
import { shellTools } from "./tools/shell.ts";
import { skillTools } from "./tools/skills.ts";
import { surfaceTools } from "./tools/surfaces.ts";
import { taskTools } from "./tools/tasks.ts";
import type { Tool } from "./tools/types.ts";
import { videoTools } from "./tools/video.ts";
import { vmTools } from "./tools/vm.ts";
import { webTools } from "./tools/web.ts";
import { workflowTool } from "./tools/workflow.ts";
import { type Gate, originsFor } from "./transport/guard.ts";
import { httpHandler } from "./transport/http.ts";
import { serveLan } from "./transport/lan.ts";
import { attachVmDisplay } from "./transport/vm-display.ts";
import { attachVoiceCall } from "./transport/voice-call.ts";
import { attachWs } from "./transport/ws.ts";
import type { Updates } from "./updates.ts";

// Not `import http from "node:http"`: that loads Node's fetch client (undici), which an idle core never uses.
// See HISTORY.md#esm-node-http.
const http = process.getBuiltinModule("node:http");

/** Engine ids a thread or agent may name: the CLI harnesses, every ACP agent, every configured provider. */
export function knownEngines(store: Store, providers: { has: (id: string) => boolean }) {
  const harnessEngines = () => ["claude", "codex", "aider", "antigravity", ...acpAgents(store).map(acpEngine)];
  return {
    harness: { has: (id: string) => harnessEngines().includes(id) },
    providers: { has: providers.has },
  };
}

/** Extensions and their plugin host. Copies changed on disk since approval are turned off at boot. */
export function extensionStack(d: {
  store: Store;
  secrets: Secrets;
  bus: Bus;
  log: Log;
  home: string;
  marketplaceIndex: string | undefined;
  fetch?: typeof fetch | undefined;
  /** This APX's version (extensions written for a newer one are refused). */
  version?: string;
}) {
  const hooks = createHooks();
  const plugins = createPlugins({
    home: d.home,
    secrets: d.secrets,
    bus: d.bus,
    hooks,
    log: d.log,
    approved: (id) => extensions.approved(id),
    sealed: (threadId) => {
      const t = d.store.threads.get(threadId);
      return Boolean(t && audienceOf(d.store, t).kind === "contact");
    },
  });
  const catalog = createCatalog({
    home: d.home,
    url: d.marketplaceIndex,
    ...(d.fetch ? { fetch: d.fetch } : {}),
    // The official catalog's copy shipped with APX, only for the official address.
    ...(d.marketplaceIndex === MARKETPLACE_INDEX ? { shipped: shippedCatalog } : {}),
  });
  const catalogs = createCatalogs({
    store: d.store,
    home: d.home,
    git: runGit,
    ...(d.fetch ? { fetch: d.fetch } : {}),
    onReading: (id, at) => d.bus.emit({ type: "extensions.catalog_reading", id, ...at }),
    onRead: () => d.bus.emit({ type: "extensions.changed" }),
  });
  const extensions = createExtensions({
    store: d.store,
    secrets: d.secrets,
    home: d.home,
    plugins,
    catalog,
    catalogs,
    ...(d.fetch ? { fetch: d.fetch } : {}),
    ...(d.version ? { version: d.version } : {}),
  });
  const changed = extensions.verify();
  if (changed.length) d.log.warn({ extensions: changed }, "extensions changed on disk were turned off");
  return { hooks, plugins, extensions };
}

/** APX's own core and panel ports on this computer: a tab never loads them nor types there unasked (DECISIONS.md#d-212). */
export function appPorts(port: number, extra: readonly string[] = []): Set<string> {
  const ports = new Set([String(port)]);
  for (const origin of originsFor(`http://127.0.0.1:${port}`, extra)) {
    const u = URL.parse(origin);
    if (u && loopbackHost(u.hostname)) ports.add(u.port || (u.protocol === "https:" ? "443" : "80"));
  }
  return ports;
}

/** Every built-in tool, plus the ones a test adds. `port` is read late: tests listen on 0. */
export function builtinTools(
  store: Store,
  home: string,
  port: () => number,
  extra: Tool[] = [],
  /** The other agent apps whose skills agents may load too. */
  skillApps?: RuntimeHomes,
  /** Where agent profiles and agent templates are found, for the super-agent's settings. */
  roots?: Parameters<typeof settingsTools>[1],
  vm?: Computer,
  signIn?: SignIn,
  fileReader?: import("./services/file-reader.ts").FileReaderOptions,
  outside?: Outside,
): Tool[] {
  const tools = [
    ...agentTools(store, outside),
    workflowTool(store),
    ...agentSetTools(store),
    ...chatTools(store),
    ...externalSessionTools(store, outside),
    ...browserTools(store, home, () => appPorts(port()), vm, signIn),
    ...surfaceTools(store, home),
    ...ownerTools(store),
    ...connectionTools(),
    ...shellTools(store, home, port, vm),
    ...vmTools(vm),
    ...fileTools(store, home, fileReader),
    ...messageTools(store, home),
    ...directoryTools(store),
    ...routineTools(store),
    ...alarmTools(),
    ...continuationTools(),
    ...limitTools(store),
    ...skillTools(store, { home, apps: skillApps }),
    ...memoryTools(store),
    ...mediaTools(store, home, vm),
    ...phoneTools(),
    ...computerTools(store),
    ...taskTools(store, home),
    ...planTools(),
    ...planUsageTools(),
    ...videoTools(findProgram("yt-dlp")),
    ...webTools((thread) => sealedSites(store, thread)),
    ...contactTools(store),
    ...requestTools(store),
    ...settingsTools(store, roots),
    ...flowTools(store),
    ...extra,
  ];
  // The owner may let an agent use one of them without asking again, as with an MCP tool (DECISIONS.md#d-062).
  return tools.map((t) => {
    if (t.approval) return t;
    // Keep deferred argument schemas deferred while adding approval metadata.
    const copy: Tool = Object.create(Object.getPrototypeOf(t), {
      ...Object.getOwnPropertyDescriptors(t),
      approval: { value: nativeApproval(t.name), enumerable: true, configurable: true, writable: true },
    });
    return copy;
  });
}

type HandlerDeps = {
  phoneLinks: Parameters<typeof phoneLinkHandlers>[0];
  account: Parameters<typeof accountHandlers>[0];
  publications: Parameters<typeof publicArtifactHandlers>[0]["publications"];
  store: Store;
  /** How agents act and how far their files reach (engine/permissions.ts). */
  permissions: Permissions;
  /** The router from inside the core (late-bound: it exists once these handlers do). */
  internal: InternalCall;
  log: Log;
  identity: Identity;
  broker: NodeBroker;
  headless: HeadlessBrowser | undefined;
  widgetPages: WidgetPages | undefined;
  /** Turns ending let go of the browser tabs they held. */
  bus: Bus;
  llmLabel: () => string;
  engine: Parameters<typeof threadHandlers>[1] & Parameters<typeof jobHandlers>[1] & Parameters<typeof taskHandlers>[1];
  upkeep: Parameters<typeof threadHandlers>[2] & Parameters<typeof gitHandlers>[1] & Pick<Upkeep, "study">;
  aside: Parameters<typeof threadHandlers>[3];
  /** Group chats of several agents (engine/group.ts). */
  groups?: Parameters<typeof threadHandlers>[4];
  memory: Parameters<typeof memoryHandlers>[1];
  memoryMaintenance: NonNullable<Parameters<typeof memoryHandlers>[2]>;
  channels: Parameters<typeof channelHandlers>[1];
  services: Parameters<typeof mediaHandlers>[0];
  scheduler: Parameters<typeof routineHandlers>[1];
  alarms: Parameters<typeof alarmHandlers>[1];
  clock?: (() => Date) | undefined;
  flows: Parameters<typeof flowHandlers>[1];
  /** Which model references a Flow's model step may name. */
  flowModel: Parameters<typeof flowHandlers>[3];
  nudges: Parameters<typeof noticeHandlers>[1];
  extensions: Parameters<typeof extensionHandlers>[0];
  extensionEvents: ExtensionEvents;
  ownTools: OwnTools;
  attentionOffers: AttentionOffers;
  mcp: Parameters<typeof extensionHandlers>[1] & Parameters<typeof mcpHandlers>[0];
  /** The owner's Google account (Calendar, Gmail). */
  google: Google;
  asana: Asana;
  providers: Parameters<typeof providerHandlers>[0];
  secrets: Parameters<typeof providerHandlers>[1];
  signIn?: SignIn;
  /** Starts the owner's Chrome when a turn asks for it closed. */
  ownersChrome?: OwnersChrome;
  chatgpt: Parameters<typeof providerHandlers>[2];
  refusedKeys: Parameters<typeof providerHandlers>[3];
  localModels: Parameters<typeof transcriptionHandlers>[1];
  localEmbeds: Parameters<typeof embeddingHandlers>[0];
  /** Voice calls: the engine that hears and speaks, and the calls it writes down. */
  voice?: Parameters<typeof callHandlers>[0];
  app: Omit<Parameters<typeof appHandlers>[0], "store" | "secrets" | "services">;
  apc: Parameters<typeof agentHandlers>[1];
  agentMigration: Parameters<typeof agentMigrationHandlers>[0];
  allHats: Parameters<typeof projectHatsHandlers>[1];
  templateRoots: Parameters<typeof teamHandlers>[2];
  /** Where profiles are found: APX's own, then the owner's installed ones. */
  profileRoots: readonly ProfileRoot[];
  engines: Parameters<typeof agentHandlers>[2];
  /** Every built-in tool: what an agent's editor offers. */
  tools: Parameters<typeof agentHandlers>[3];
  desktop: Parameters<typeof fileHandlers>[1];
  desktopInstaller: Parameters<typeof desktopInstallHandlers>[0];
  /** Where Claude Code and Codex keep the owner's own sessions. */
  native: Parameters<typeof sessionHandlers>[1];
  /** The owner's other programs that keep sessions here. */
  outside: Outside;
  /** Other agent apps' folders that get APX's skills for them. */
  runtimeHomes: Parameters<typeof resourceHandlers>[0]["runtimeHomes"];
  updates: Updates;
  telemetry: Telemetry;
  /** Release news the super-agent tells. */
  news: Parameters<typeof newsHandlers>[0];
  /** The panel build being served (its entry file). */
  panel: () => string | undefined;
  /** The addresses a paired device may reach this core on. */
  addresses: () => string[];
  /** Who may reach this core (this computer, the network, the tailnet). */
  access: Parameters<typeof accessHandlers>[0];
  /** This computer's own pages, opened from another device. */
  pages: Parameters<typeof accessHandlers>[1];
  webhooks: Parameters<typeof webhookHandlers>[0];
  publicCredentials: Parameters<typeof webhookHandlers>[1];
  /** What asks an integration's remote server about the owner's account (tests pass a fake). */
  integrationFetch?: typeof fetch | undefined;
  /** The owner's shells in a chat's folder. */
  terminals: Parameters<typeof terminalHandlers>[1];
  /** What the computer has and what APX takes of it. */
  usage: Parameters<typeof usageHandlers>[0];
  /** The APX home by area, clearing what APX rebuilds, and the disk's free space. */
  storage: Parameters<typeof storageHandlers>[0];
  activityReview: Parameters<typeof activityReviewHandlers>[0];
  discovery: Parameters<typeof discoveryHandlers>[0];
  car: Parameters<typeof carHandlers>[0];
};

/** The handler table the router serves: one entry per protocol method. */
export function coreHandlers(d: HandlerDeps & { vm?: Computer | undefined }) {
  const app = appHandlers({ ...d.app, store: d.store, secrets: d.secrets, services: d.services });
  const agents = agentHandlers(d.store, d.apc, d.engines, d.tools, d.channels);
  // What the owner adds by hand reaches the super-agent, which offers to adapt it; an agent's own calls do not.
  const added = (ctx: CallContext, a: Added) => {
    if (ctx.actor === "human" && !ctx.agent) tellAdded(d.store, d.engine.admit, a);
  };
  // What the owner connects reaches the agent that offered it on a card and waits for it.
  const connected = (ctx: CallContext, what: Connected["what"], ids: string[]) => {
    if (ctx.actor === "human" && !ctx.agent)
      for (const id of ids) wakeAfterConnect(d.store, d.engine.admit, { what, id });
  };
  const integrations = integrationHandlers({
    store: d.store,
    secrets: d.secrets,
    mcp: d.mcp,
    google: d.google,
    asana: d.asana,
    ...(d.integrationFetch ? { fetch: d.integrationFetch } : {}),
  });
  const channelsH = channelHandlers(d.store, d.channels, d.nudges, d.engine.admit, d.clock);
  const browser = browserHandlers(
    d.broker,
    d.headless,
    d.bus,
    d.vm,
    d.store,
    d.signIn && { secrets: d.secrets, signIn: d.signIn },
    d.ownersChrome,
  );
  const runs = runHandlers(d.store, d.engine, d.publications);
  return {
    ...phoneLinkHandlers(d.phoneLinks),
    ...accountHandlers(d.account),
    ...agentMigrationHandlers(d.agentMigration),
    ...projectHatsHandlers(d.store, d.allHats),
    ...myHatsHandlers(d.store, d.engines, d.upkeep.study, (message, hat) =>
      wakeAfterHat(d.store, d.engine.admit, message, hat),
    ),
    ...publicArtifactHandlers({ store: d.store, publications: d.publications }),
    ...environmentHandlers(d.store, d.vm, d.engine.cancel),
    ...desktopInstallHandlers(d.desktopInstaller),
    ...updateHandlers(d.updates),
    ...telemetryHandlers(d.telemetry, d.store),
    ...newsHandlers(d.news),
    ...usageHandlers(d.usage),
    ...storageHandlers(d.storage),
    ...activityReviewHandlers(d.activityReview),
    ...autoDecisionHandlers(d.store),
    ...discoveryHandlers(d.discovery),
    ...carHandlers(d.car),
    ...systemHandlers(d.identity, d.app.home, d.panel, () => ({
      protocol: { status: "ok" },
      browser: d.broker.withCap(BROWSER_CAP)
        ? { status: "ok", detail: d.broker.withCap(BROWSER_CAP)?.name ?? "" }
        : d.headless?.available()
          ? { status: "ok", detail: "headless Chrome (no desktop app connected)" }
          : { status: "off", detail: "no desktop node connected" },
      agent: { status: "ok", detail: d.llmLabel() },
    })),
    ...browser,
    ...threadHandlers(d.store, d.engine, d.upkeep, d.aside, d.groups, (ref) => refProblem(ref, d.engines, undefined)),
    ...threadAdminHandlers(d.store, d.app.home, d.vm?.beforeDelete),
    ...runs,
    ...browserEnterHandlers({ store: d.store, browser, respond: runs["runs.respond"], engine: d.engine }),
    ...signInCardHandlers({ store: d.store, secrets: d.secrets, signIn: d.signIn, respond: d.engine.respond }),
    ...jobHandlers(d.store, d.engine),
    ...workflowHandlers(d.store, d.engine),
    ...memoryHandlers(d.store, d.memory, d.memoryMaintenance),
    ...channelsH,
    ...contactSourceHandlers(d.store),
    "channels.add": async (p: Parameters<(typeof channelsH)["channels.add"]>[0], ctx: CallContext) => {
      // A sign-in may name the owner's saved variables: their values go in here, never back to who asked.
      const project = ctx.agent && d.store.threads.get(ctx.agent.thread_id)?.project_id;
      const kept =
        p.token && d.signIn
          ? storedSignIn(
              { secrets: d.secrets, signIn: d.signIn },
              lineage(d.store.projects, project ?? undefined),
              p.token,
            )
          : undefined;
      const email = p.email && kept?.username && !p.email.username ? { ...p.email, username: kept.username } : p.email;
      const r = await channelsH["channels.add"]({
        ...p,
        ...(kept ? { token: kept.token } : {}),
        ...(email ? { email } : {}),
      });
      connected(ctx, "channel", [p.type]);
      return r;
    },
    ...attentionHandlers(d.store, d.mcp, d.ownTools, d.attentionOffers),
    ...channelSetupHandlers(d.store, d.channels, d.attentionOffers),
    ...ownToolHandlers(d.store, d.ownTools),
    ...bookingHandlers(d.store, d.google, d.channels),
    ...emailSignatureHandlers(d.store, d.google),
    ...mailHandlers(d.store, d.google, d.channels),
    ...mediaHandlers(d.services, d.store, d.app.home),
    ...transcriptionHandlers(d.services, d.localModels),
    ...callHandlers(d.voice),
    ...embeddingHandlers(d.localEmbeds, () => d.memory.engine()),
    ...panelModeHandlers(d.store, d.bus),
    ...prepareHandlers({
      store: d.store,
      local: d.localEmbeds,
      engine: () => d.memory.engine(),
      voice: d.voice,
      chatgpt: () => d.chatgpt.login.has(),
    }),
    ...taskHandlers(d.store, d.engine, d.app.home, (ref) => refProblem(ref, d.engines, undefined)),
    ...taskStageHandlers(d.store),
    ...taskHoldHandlers(d.store, d.engine),
    ...taskAnswerHandlers(d.store, d.engine),
    ...taskToChatHandlers(d.store, d.engine, (agent, thread) => d.permissions.agentIn(agent, thread)),
    ...taskWorkHandlers(d.store),
    ...routineHandlers(d.store, d.scheduler, d.profileRoots),
    ...alarmHandlers(d.store, d.alarms, d.clock),
    ...continuationHandlers(d.store, d.clock),
    ...flowHandlers(d.store, d.flows, d.publicCredentials, d.flowModel, d.bus),
    ...noticeHandlers(d.store, d.nudges),
    ...offerHandlers(d.store, d.engine.admit, d.internal, (ref) => refProblem(ref, d.engines, undefined)),
    ...notificationHandlers(d.store),
    ...clientHandlers(d.store),
    ...deviceHandlers(d.store, { addresses: d.addresses, onRevoke: (id) => d.vm?.revokeDevice(id) }),
    ...accessHandlers(d.access, d.pages),
    ...webhookHandlers(d.webhooks, d.publicCredentials),
    ...phoneHandlers(d.broker, d.store, d.app.home, () => d.car.configure({ enabled: false })),
    ...computerHandlers(d.broker, d.store, d.app.home, d.engine, (thread) => Boolean(d.vm?.hasThread(thread)), d.bus),
    ...extensionHandlers(d.extensions, d.mcp, d.bus, d.store),
    ...extensionEventHandlers(d.extensionEvents),
    // Native integrations share the project switches of global servers, without starting an MCP.
    ...mcpHandlers(d.mcp, d.store, (name) =>
      name === "asana" ? d.asana.connected() : isGoogleId(name) && d.google.connected(name),
    ),
    ...integrations,
    "integrations.connect": async (
      p: Parameters<(typeof integrations)["integrations.connect"]>[0],
      ctx: CallContext,
    ) => {
      const r = await integrations["integrations.connect"](p);
      connected(ctx, "integration", [p.id]);
      return r;
    },
    "integrations.oauth_finish": async (
      p: Parameters<(typeof integrations)["integrations.oauth_finish"]>[0],
      ctx: CallContext,
    ) => {
      const r = await integrations["integrations.oauth_finish"](p);
      connected(ctx, "integration", [r.id, ...(r.also ?? [])]);
      return r;
    },
    ...asanaHandlers(d.store, d.asana),
    ...resourceHandlers({
      store: d.store,
      home: d.app.home,
      secrets: d.secrets,
      mcp: d.mcp.config,
      desktop: d.desktop,
      runtimeHomes: d.runtimeHomes,
      providerIds: () => d.providers.all().map((p) => p.id),
    }),
    ...providerHandlers(d.providers, d.secrets, d.chatgpt, d.refusedKeys),
    ...instanceHandlers({
      store: d.store,
      secrets: d.secrets,
      home: d.app.home,
      userHome: os.homedir(),
      version: d.identity.version,
      register: (dir) => void d.apc.register(dir),
      setChannel: (id, config) => d.channels.set(id, config),
      mcpChanged: (name) => d.mcp.drop({ scope: "global", name }),
      nextFor: (s) => d.scheduler.nextFor(s),
    }),
    ...app,
    "projects.create": (p: Parameters<(typeof app)["projects.create"]>[0], ctx: CallContext) => {
      const r = app["projects.create"](p);
      added(ctx, { what: "project", id: r.project.id, name: r.project.name });
      return r;
    },
    "projects.register": (p: Parameters<(typeof app)["projects.register"]>[0], ctx: CallContext) => {
      const r = app["projects.register"](p);
      added(ctx, { what: "project", id: r.project.id, name: r.project.name });
      return r;
    },
    ...artifactHandlers({
      store: d.store,
      secrets: d.secrets,
      home: d.app.home,
      checkPage: d.headless?.available()
        ? (html, onCall) => d.headless?.checkPage(html, onCall) ?? Promise.resolve({ errors: [], text: "", views: [] })
        : undefined,
      widgetPages: d.widgetPages,
    }),
    ...agents,
    ...teamHandlers(d.store, d.apc, d.templateRoots, (s) => d.scheduler.nextFor(s)),
    ...fileHandlers(d.store, d.desktop, d.app.home),
    ...gitHandlers(d.store, d.upkeep),
    ...terminalHandlers(d.store, d.terminals, d.app.home),
    ...hermesHandlers(d.store, d.internal),
    ...sessionHandlers(d.store, d.native, d.outside, {
      home: d.app.home,
      apc: d.apc,
      ask: (agent, about, system, user) => d.upkeep.study(agent, system, user, about),
      call: d.internal,
      agentIn: (agent, thread) => d.permissions.agentIn(agent, thread),
    }),
    ...setupHandlers({
      store: d.store,
      apc: d.apc,
      secrets: d.secrets,
      channels: d.channels,
      services: d.services,
      providers: d.providers,
      runProfile: (id, values) => {
        const manifest = listProfiles(d.profileRoots).find((p) => p.id === id);
        if (!manifest) return false;
        const lang = d.store.settings.get("owner_language") || "es";
        applyProfile(d.store, { manifest, values, lang, nextFor: (s) => d.scheduler.nextFor(s) });
        return true;
      },
      reindex: () => {
        void d.memory.index().catch((err) => d.log.warn({ err: errorMessage(err, 200) }, "memory indexing failed"));
      },
      v1Home: d.app.v1.home,
      v1Url: d.app.v1.url,
      v2Home: d.app.home,
    }),
    ...composerHandlers({
      store: d.store,
      home: d.app.home,
      scopeOf: (caller) => d.permissions.forCaller(caller),
      locate: (thread, file) => d.permissions.pathAsync(thread, file),
      services: d.services,
      checkModel: (ref, session) => refProblem(ref, d.engines, session),
    }),
  };
}

/** The panel built by `pnpm --filter @apx/web build`, when present next to the core in the workspace. */
function workspaceWebDist(): string | undefined {
  const dist = path.resolve(import.meta.dirname, "../../web/dist");
  return fs.existsSync(path.join(dist, "index.html")) ? dist : undefined;
}

/** The panel folder the core serves: the configured one, or the workspace build. */
export const servedPanel = (config: CoreConfig) => config.webDist ?? workspaceWebDist();

let entryCache: { at: number; entry: string | undefined } | undefined;
/** The served panel's entry script (hashed per build), read again only when index.html changes. */
export function panelEntry(dist: string | undefined): string | undefined {
  if (!dist) return undefined;
  try {
    const file = path.join(dist, "index.html");
    const at = fs.statSync(file).mtimeMs;
    if (entryCache?.at !== at)
      entryCache = { at, entry: /src="[^"]*\/(index-[\w-]+\.js)"/.exec(fs.readFileSync(file, "utf8"))?.[1] };
    return entryCache.entry;
  } catch {
    return undefined;
  }
}

/**
 * Where a device on the network may reach this core: none while it listens only on this computer; each of the machine's
 * network addresses (LAN, Tailscale) when it listens on all of them.
 */
export function reachableAt(host: string, port: number, publicUrl?: string): string[] {
  const own = publicUrl ? [publicUrl] : [];
  return [...own, ...networkAddresses(host, port).filter((u) => u !== publicUrl)];
}

function networkAddresses(host: string, port: number): string[] {
  if (LOOPBACK_HOSTS.has(host)) return [];
  if (host !== "0.0.0.0" && host !== "::") return [`http://${host.includes(":") ? `[${host}]` : host}:${port}`];
  return Object.values(os.networkInterfaces())
    .flat()
    .flatMap((a) => (a && !a.internal && a.family === "IPv4" ? [`http://${a.address}:${port}`] : []));
}
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

/** The panel may also be opened at the public URL (a Tailscale name) or at any address the core is reachable on. */
export function exposedOrigins(config: Pick<CoreConfig, "host" | "publicUrl">, port: number): string[] {
  const origins = new Set<string>();
  for (const u of reachableAt(config.host, port, config.publicUrl)) {
    try {
      origins.add(new URL(u).origin);
    } catch {
      // A malformed APX_PUBLIC_URL allows nothing extra.
    }
  }
  return [...origins];
}

/** How long the core keeps an idle HTTP connection open for its next request. */
const KEEP_ALIVE_MS = 65_000;

/** HTTP + WebSocket transports over one dispatcher; resolves once the port is bound. */
export async function listen(
  config: CoreConfig,
  d: {
    dispatch: Dispatch;
    store: Store;
    log: Log;
    identity: Identity;
    broker: NodeBroker;
    bus: Bus;
    vm?: Computer | undefined;
    voice?: Parameters<typeof callHandlers>[0];
  },
) {
  const allowedOrigins = originsFor(`http://${config.host}:${config.port || 7440}`, config.allowedOrigins);
  const gate: Gate = {
    allowedOrigins,
    token: config.token,
    device: (token) => Boolean(d.store.devices.byToken(token)),
  };
  const server = http.createServer(
    httpHandler(
      d.dispatch,
      d.log,
      gate,
      servedPanel(config),
      storedPublicPages(d.store),
      (token) => d.store.clients.byToken(token),
      (token) => d.store.devices.byToken(token),
    ),
  );
  // Idle connections stay open far longer than a client reuses one (fetch: about 4 s), so a client never reuses a
  // connection the core is closing; Node's 5 s default reset calls after a stall. See HISTORY.md#loopback-keep-alive.
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 1000;
  const display = d.vm ? attachVmDisplay(server, d.vm, gate) : undefined;
  const calls = d.voice
    ? attachVoiceCall(server, {
        ...d.voice,
        engine: d.voice.callEngine ?? d.voice.engine,
        services: d.voice.callServices,
        gate,
        log: d.log,
      })
    : undefined;
  const wss = attachWs(server, {
    streamPaths: [...(d.vm ? ["/vm-display"] : []), ...(calls ? ["/voice-call"] : [])],
    dispatch: d.dispatch,
    identity: d.identity,
    log: d.log,
    broker: d.broker,
    bus: d.bus,
    gate,
    deviceOf: (token) => d.store.devices.byToken(token),
    clientOf: (token) => d.store.clients.byToken(token),
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });
  const { port } = server.address() as AddressInfo;
  for (const origin of originsFor(`http://${config.host}:${port}`, config.allowedOrigins)) allowedOrigins.add(origin);
  // Known once bound: a test or an APX_PORT=0 core only learns its port here.
  for (const o of exposedOrigins(config, port)) allowedOrigins.add(o);
  const lan = serveLan(
    config,
    server,
    (key) => Boolean(d.store.devices.byToken(key)),
    () => d.log.warn({}, "Local TLS unavailable; using remote access"),
  );
  gate.lanAddress = lan.address;
  return {
    port,
    url: `http://${config.host}:${port}`,
    async close() {
      lan.close();
      display?.close();
      calls?.close();
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
