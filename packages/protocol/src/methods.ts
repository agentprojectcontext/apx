// Method registry: the single source of truth for what the core answers.
// Adding a method = one entry here + one handler in apps/core/src/rpc. Every client gets the types for free.
import { z } from "zod";
import { accountMethods } from "./account.ts";
import { activityReviewMethods } from "./activity-review.ts";
import { agentMigrationMethods } from "./agent-migration.ts";
import { alarmMethods } from "./alarms.ts";
import { appMethods } from "./app-methods.ts";
import { artifactMethods } from "./artifact-methods.ts";
import { asanaMethods } from "./asana-methods.ts";
import { attentionMethods } from "./attention-methods.ts";
import { autoDecisionMethods } from "./auto-decisions.ts";
import { browserMethods } from "./browser.ts";
import { callMethods } from "./call-methods.ts";
import { carMethods } from "./car.ts";
import { channelMethods } from "./channel-methods.ts";
import { contactSourceMethods } from "./contact-sources.ts";
import { continuationMethods } from "./continuations.ts";
import { deferMethod } from "./defer-method.ts";
import { desktopInstallMethods } from "./desktop-install.ts";
import { deviceMethods } from "./device-methods.ts";
import { discoveryMethods } from "./discovery.ts";
import { emailSignatureMethods } from "./email-signatures.ts";
import { engineUsageMethods } from "./engine-usage.ts";
import { environmentMethods } from "./environment-methods.ts";
import { extensionEventMethods } from "./extension-events.ts";
import { flowMethods } from "./flow-methods.ts";
import { hermesMethods } from "./hermes-methods.ts";
import { instanceMethods } from "./instance-methods.ts";
import { mailMethods } from "./mail-methods.ts";
import { myHatsMethods } from "./my-hats.ts";
import { ownToolMethods } from "./own-tool-methods.ts";
import { phoneLinkMethods } from "./phone-link-methods.ts";
import { projectHatsMethods } from "./project-hats.ts";
import { publicArtifactMethods } from "./public-artifacts.ts";
import { schemaFields } from "./schema-fields.ts";
import { storageMethods } from "./storage-methods.ts";
import { tableMethods } from "./table-methods.ts";
import { telemetryMethods } from "./telemetry-methods.ts";
import { terminalMethods } from "./terminal-methods.ts";
import { threadMethods } from "./thread-methods.ts";
import { updateCoordinationMethods } from "./update-coordination.ts";
import { usageMethods } from "./usage-methods.ts";

export const SubsystemStatus = z.object(
  schemaFields({
    status: () => z.enum(["ok", "degraded", "down", "off"]),
    detail: () => z.string().optional(),
  }),
);

export const Health = z.object(
  schemaFields({
    name: () => z.literal("apx-core"),
    version: () => z.string(),
    /** Git sha of the running code: answers "is the daemon running my code?". */
    code_sha: () => z.string(),
    home_id: () => z.string(),
    protocol: () => z.number().int(),
    started_at: () => z.string(),
    uptime_s: () => z.number(),
    /** What the core process takes in memory (resident), in MB. */
    rss_mb: () => z.number().optional(),
    subsystems: () => z.record(z.string(), SubsystemStatus),
    /** The panel build the core serves now (its entry file): a panel showing another one is out of date. */
    panel: () => z.string().optional(),
  }),
);
export type Health = z.infer<typeof Health>;

export const LogLine = z.object(
  schemaFields({
    t: () => z.string().optional(),
    level: () => z.enum(["info", "warn", "error"]),
    /** Who wrote it: the core's logger, or "output" for anything else the process printed (a crash's trace). */
    scope: () => z.string(),
    msg: () => z.string(),
    /** The line's other fields, as JSON. */
    detail: () => z.string().optional(),
  }),
);
export type LogLine = z.infer<typeof LogLine>;

export type MethodDef = {
  params: z.ZodType;
  result: z.ZodType;
  /** true → the call must carry an idempotency key. */
  effect: boolean;
  /** "human" → only a human operator may call it (never an agent, a tool or an agent client). Default: anyone. */
  access?: "human";
  /** false → its result is never kept for a retried request (it holds something shown once, like a token). */
  replay?: false;
  /** true → callable without the core's token (still from an allowed origin): pairing a device, whose code is the key. */
  open?: true;
  /** Only direct loopback requests may control installation on the core's computer. */
  local?: true;
};

export const methods = {
  ...extensionEventMethods,
  "system.health": deferMethod({
    params: () => z.object({}).strict(),
    result: () => Health,
    effect: false,
  }),
  "system.ping": deferMethod({
    params: () =>
      z
        .object({
          echo: z.string().max(200).optional(),
        })
        .strict(),
    result: () =>
      z.object({
        pong: z.string(),
        at: z.string(),
      }),
    effect: false,
  }),
  /** The newest lines of the core's log (<home>/logs/core.log) that match, oldest first; `more`: older ones match too. */
  "system.logs": deferMethod({
    params: () =>
      z
        .object({
          limit: z.number().int().min(1).max(1000).default(300),
          level: z.enum(["info", "warn", "error"]).optional(),
          scope: z.string().max(80).optional(),
          q: z.string().max(200).optional(),
        })
        .strict(),
    result: () =>
      z.object({
        path: z.string(),
        exists: z.boolean(),
        lines: z.array(LogLine),
        scopes: z.array(z.string()),
        more: z.boolean(),
      }),
    effect: false,
    access: "human",
  }),
  ...browserMethods,
  ...accountMethods,
  ...appMethods,
  ...attentionMethods,
  ...ownToolMethods,
  ...channelMethods,
  ...contactSourceMethods,
  ...alarmMethods,
  ...continuationMethods,
  ...artifactMethods,
  ...publicArtifactMethods,
  ...asanaMethods,
  ...deviceMethods,
  ...phoneLinkMethods,
  ...environmentMethods,
  ...callMethods,
  ...flowMethods,
  ...hermesMethods,
  ...tableMethods,
  ...desktopInstallMethods,
  ...threadMethods,
  ...terminalMethods,
  ...telemetryMethods,
  ...usageMethods,
  ...storageMethods,
  ...activityReviewMethods,
  ...autoDecisionMethods,
  ...discoveryMethods,
  ...carMethods,
  ...agentMigrationMethods,
  ...myHatsMethods,
  ...projectHatsMethods,
  ...instanceMethods,
  ...engineUsageMethods,
  ...emailSignatureMethods,
  ...mailMethods,
  ...updateCoordinationMethods,
} as const satisfies Record<string, MethodDef>;

export type MethodName = keyof typeof methods;
export type Params<M extends MethodName> = z.input<(typeof methods)[M]["params"]>;
/** Params after validation (defaults applied): what handlers receive. */
export type ParsedParams<M extends MethodName> = z.output<(typeof methods)[M]["params"]>;
export type Result<M extends MethodName> = z.output<(typeof methods)[M]["result"]>;

export function isMethodName(name: string): name is MethodName {
  return Object.hasOwn(methods, name);
}

/** The methods an outside app may call, by scope; anything else is refused to it. */
export const SCOPE_METHODS: Record<"chat" | "browser", readonly MethodName[]> = {
  chat: ["agents.list", "threads.create", "threads.get", "threads.part", "threads.send"],
  browser: (Object.keys(browserMethods) as MethodName[]).filter(
    // Signing in with the owner's stored secrets is for APX's own agents only (DECISIONS.md#d-193).
    (m) => methodAccess(m) !== "human" && m !== "browser.approval_context" && m !== "browser.sign_in",
  ),
};

/** Whether a method may be called without the core's token (see MethodDef.open). */
export function methodOpen(name: string): boolean {
  return isMethodName(name) && (methods[name] as MethodDef).open === true;
}

export function methodAccess(name: MethodName): "any" | "human" {
  return (methods[name] as MethodDef).access ?? "any";
}
