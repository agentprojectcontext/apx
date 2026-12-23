#!/usr/bin/env node
// A whole APX apart from the owner's: its own core on its own port and home (a temp folder), a model that answers
// without calling anyone, an emulated Telegram, an APX v1 and Claude Code sessions to import, and a project folder.
// Nothing here touches ~/.apx, the Keychain or a real service. Playwright starts it (webServer); `node e2e/env.ts`
// runs it by hand. A small control API lets tests act as the outside world (a Telegram user writing).
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fakeDiscord } from "../apps/core/src/channels/fake-discord.test-support.ts";
import { fakeSlack } from "../apps/core/src/channels/fake-slack.test-support.ts";
import { fakeTelegram } from "../apps/core/src/channels/fake-telegram.test-support.ts";
import { fakeGoogle } from "../apps/core/src/integrations/fake-google.test-support.ts";
import { removeDir } from "../apps/core/src/testkit/platform.ts";
import { compileCacheEnv } from "../scripts/compile-cache.ts";
import { desktopAppRecord } from "./fake-desktop-app.ts";
import { fakeLlm } from "./fake-llm.ts";
import { fakeLocalModels } from "./fake-local-models.ts";
import { writeFixtures } from "./fixtures.ts";
import { coreOwnsHome, makeSandboxDir, portTaken, sweepLeftSandboxes } from "./sandbox.ts";

const root = path.resolve(import.meta.dirname, "..");
export const E2E = {
  port: Number(process.env.E2E_PORT ?? 7460),
  control: Number(process.env.E2E_CONTROL_PORT ?? 7461),
  telegramToken: "123456789:AAE2eFakeTokenForTheEmulatedBot0",
  discordToken: "MTIzNDU2Nzg5MDEyMzQ1Njc4.GfAkE1.e2eFakeTokenForTheEmulatedDiscordBot",
  slackTokens: { bot: "xoxb-1234-e2e-fake-bot", app: "xapp-1-e2e-fake-app" },
  /** Which run this sandbox belongs to (playwright.config.ts): specs refuse a control API that reports another. */
  run: process.env.E2E_RUN ?? "manual",
};
// Starting beside something already listening would leave the specs talking to it instead of this sandbox.
for (const port of [E2E.port, E2E.control])
  if (await portTaken(port)) {
    console.error(`apx e2e: port ${port} is already in use; free it or pick other E2E_* ports`);
    process.exit(1);
  }

const keep = Boolean(process.env.E2E_KEEP);
// Runs killed before they stopped (a crash, a forced quit) left their sandbox; each holds a whole APX home.
const left = await sweepLeftSandboxes();
if (left.length) console.log(`apx e2e: removed ${left.length} sandbox(es) earlier runs left behind`);
const dir = makeSandboxDir(keep);
const llm = await fakeLlm();
// v1's embedding engine is the fake model's server (Ollama-style), never one running on this machine.
const fx = writeFixtures(dir, { embedUrl: llm.url.replace(/\/v1$/, "") });
const tg = await fakeTelegram(E2E.telegramToken);
const dc = await fakeDiscord(E2E.discordToken);
// The bot's server: a room it may write in, and an announcements room whose overwrite takes "Send messages" from it.
dc.guild.channels = [
  { id: "100000000000000001", name: "general", type: 0 },
  {
    id: "100000000000000002",
    name: "anuncios",
    type: 5,
    permission_overwrites: [{ id: "7001", type: 0, allow: "0", deny: String(1 << 11) }],
  },
];
const sl = await fakeSlack(E2E.slackTokens);
const localApp = await fakeLocalModels(llm.url);
const google = await fakeGoogle();
// A service on this computer that Flow HTTP steps may call (the only one: APX_FLOW_HTTP_ALLOW); it keeps what came.
const calls: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
const service = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c: Buffer) => {
    body += c.toString("utf8");
  });
  req.on("end", () => {
    calls.push({ method: req.method, url: req.url, headers: req.headers, body });
    res.writeHead(201, { "content-type": "application/json" });
    res.end(JSON.stringify({ enrolled: true, list: "nurture-web" }));
  });
});
await new Promise<void>((r) => service.listen(0, "127.0.0.1", r));
const serviceUrl = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;

const hook = path.join(root, "e2e/baileys-hook.ts");
const desktopTrashRecord = path.join(dir, "desktop-trash.jsonl");
// The APX app "installed on this computer" for the core (e2e/fake-desktop-app.ts), never the machine's own.
const desktopApp = path.join(dir, "desktop-app");
const core = spawn(process.execPath, ["--no-warnings", "--import", hook, path.join(root, "e2e/start-core.ts")], {
  cwd: root,
  // The channel carries /clock to the core (e2e/start-core.ts).
  stdio: ["ignore", "pipe", "pipe", "ipc"],
  env: {
    // Only the sandbox's own CLIs, node and the system: none of the machine's agents (claude, codex, opencode…).
    PATH: [fx.bin, "/usr/bin", "/bin"].join(path.delimiter),
    HOME: process.env.HOME ?? os.homedir(),
    ...compileCacheEnv(root),
    APX_HOME: fx.home,
    APX_PORT: String(E2E.port),
    // Browser regression tests resolve this insecure origin to loopback. Only allowed as an origin: a public URL
    // would make the core count as exposed, and Devices would ask for a restart it never needs.
    APX_ALLOWED_ORIGINS: `http://panel.test:${E2E.port}`,
    APX_SECRETS: "file",
    APX_UPDATES: "off",
    // Offline by default; catalog scenarios may provide an isolated fixture server.
    APX_MARKETPLACE_INDEX: process.env.E2E_MARKETPLACE_INDEX ?? "off",
    // A sandbox never reports to the APX project.
    APX_TELEMETRY: "off",
    APX_AGENT_NAME: "Roby",
    APX_V1_HOME: fx.v1,
    APX_V1_URL: "http://127.0.0.1:9",
    CLAUDE_CONFIG_DIR: fx.claude,
    // Never the owner's other agent apps' skills (~/.cursor, ~/.agents).
    APX_APPS_HOME: dir,
    CODEX_HOME: fx.codex,
    APX_LLM_BASE_URL: llm.url,
    APX_LLM_KEY: "e2e",
    APX_LLM_MODELS: "fake-1,fake-2",
    // The model list is asked again after a passing failure, here after a blink instead of 5s, 15s and 45s.
    APX_STEP_PATIENCE_MS: "20,40",
    // Each model is tried again from 10ms on instead of 0.8s, so a dropped connection fails within a spec's wait.
    APX_LLM_RETRY_MS: "10",
    APX_TELEGRAM_API: tg.url,
    APX_DISCORD_API: dc.urls.api,
    APX_DISCORD_GATEWAY: dc.urls.gateway,
    APX_SLACK_API: sl.api,
    APX_GOOGLE_API: google.url,
    APX_FLOW_HTTP_ALLOW: serviceUrl.replace("http://", ""),
    // Never the owner's own Messages, even when the sandbox runs on their Mac.
    APX_IMESSAGE: "off",
    // Never the machine's own Ollama: memory's local embedding models are looked for where nothing answers.
    APX_OLLAMA_URL: "http://127.0.0.1:9",
    // Never the machine's own Ollama or LM Studio either: the only model app on "this computer" is the fake one.
    APX_LOCAL_MODELS: `ollama:${localApp.port}`,
    E2E_RUN: E2E.run,
    E2E_WA_PORT: process.env.E2E_WA_PORT,
    E2E_DESKTOP_TRASH_RECORD: desktopTrashRecord,
    E2E_DESKTOP_APP: desktopApp,
    // Anything the core hands an app opens on the sandbox's data, never the machine app's saved connection.
    APX_DESKTOP_DATA: path.join(desktopApp, "data"),
    E2E_PROJECT_ROOT: fx.repo,
  },
});
let whatsappPort: number | undefined;
core.once("message", (message: { whatsappPort?: number }) => {
  whatsappPort = message.whatsappPort;
});
const log = fs.createWriteStream(path.join(dir, "core.log"));
core.stdout?.pipe(log);
core.stderr?.pipe(log);

let ready = false;
/** The outside world for the tests: a Telegram user writing, what the bot sent, where things are. */
const control = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => {
    raw += c;
  });
  req.on("end", () => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    if (req.url === "/ready") return json(ready ? 200 : 503, { ready });
    if (req.url === "/info")
      return json(200, {
        run: E2E.run,
        dir,
        repo: fx.repo,
        home: fx.home,
        token: E2E.telegramToken,
        discord: E2E.discordToken,
        slack: E2E.slackTokens,
        core: `http://127.0.0.1:${E2E.port}`,
        whatsappPort,
        llm: llm.url.replace(/\/v1$/, ""),
        service: serviceUrl,
      });
    if (req.url === "/service/calls") return json(200, { calls });
    // The core's clock stopped at `at`, or running again (null); answered once the core has it.
    if (req.url === "/clock" && req.method === "POST") {
      core.once("message", () => json(200, { ok: true }));
      core.send({ clock: typeof body.at === "string" ? body.at : null });
      return;
    }
    if (req.url === "/tg/message" && req.method === "POST") {
      // In a group: its chat, and what the message carries (an @mention's entities).
      const chat = body.chat as { id: number; type: string; title: string } | undefined;
      const extra = (body.extra ?? {}) as Record<string, unknown>;
      tg.message(body.from as { id: number; name: string }, String(body.text ?? ""), chat, extra);
      return json(200, { ok: true });
    }
    if (req.url?.startsWith("/tg/sent")) {
      const chat = new URL(req.url, "http://x").searchParams.get("chat");
      return json(200, { sent: chat ? tg.messagesTo(Number(chat)).map((s) => s.body) : tg.sent });
    }
    if (req.url?.startsWith("/tg/drafts")) {
      const chat = new URL(req.url, "http://x").searchParams.get("chat");
      const drafts = tg.sent.filter((s) => s.method === "sendMessageDraft" && String(s.body.chat_id) === chat);
      return json(200, { drafts: drafts.map((s) => s.body) });
    }
    // Discord and Slack: someone writing to the bot in a direct message, and what the bot sent to them.
    if (req.url === "/dc/message" && req.method === "POST") {
      const room = typeof body.room === "string" ? body.room : undefined;
      dc.message(body.from as { id: string; name: string }, String(body.text ?? ""), room ? { room } : {});
      return json(200, { ok: true });
    }
    if (req.url?.startsWith("/dc/room")) {
      const room = new URL(req.url, "http://x").searchParams.get("room") ?? "";
      return json(200, {
        sent: dc.messagesTo(room).map((s) => ({ text: s.body.content, reply: Boolean(s.body.message_reference) })),
      });
    }
    if (req.url?.startsWith("/dc/sent")) {
      const user = new URL(req.url, "http://x").searchParams.get("user") ?? "";
      return json(200, { sent: dc.messagesTo(dc.dm(user)).map((s) => ({ text: s.body.content })) });
    }
    if (req.url === "/sl/message" && req.method === "POST") {
      sl.message(body.from as { id: string }, String(body.text ?? ""));
      return json(200, { ok: true });
    }
    if (req.url?.startsWith("/sl/sent")) {
      const user = new URL(req.url, "http://x").searchParams.get("user") ?? "";
      return json(200, { sent: sl.messagesTo(sl.dm(user)).map((s) => ({ text: s.body.text })) });
    }
    if (req.url === "/llm/worker-gate" && req.method === "POST") {
      if (typeof body.hold !== "boolean") return json(400, { error: "invalid worker gate" });
      llm.workerGate(body.hold);
      return json(200, { ok: true });
    }
    if (req.url === "/llm/stream-gate" && req.method === "POST") {
      if (typeof body.text !== "string" || !["hold", "next", "clear"].includes(String(body.action)))
        return json(400, { error: "invalid stream gate" });
      llm.streamGate(body.text, body.action as "hold" | "next" | "clear");
      return json(200, { ok: true });
    }
    if (req.url === "/llm/calls") return json(200, { calls: llm.calls.length });
    if (req.url === "/llm/carried" && req.method === "POST")
      return json(200, { carried: llm.carried(String(body.text ?? "")) });
    // The model app on this computer opened or closed.
    if (req.url === "/local-models" && req.method === "POST") {
      localApp.set(body.open === true);
      return json(200, { ok: true });
    }
    if (req.url === "/local-models") return json(200, { chats: localApp.chats() });
    if (req.url === "/desktop/app") return json(200, desktopAppRecord(desktopApp));
    if (req.url === "/desktop/trash")
      return json(200, {
        paths: fs.existsSync(desktopTrashRecord)
          ? fs
              .readFileSync(desktopTrashRecord, "utf8")
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line))
          : [],
      });
    json(404, { error: "no such control" });
  });
});
control.once("error", (error) => {
  console.error(`apx e2e: control API: ${error.message}`);
  core.kill("SIGKILL");
  process.exit(1);
});
control.listen(E2E.control, "127.0.0.1");

// Ready only after the phone is listening and this sandbox's own core answers (its home's id).
const coreUrl = `http://127.0.0.1:${E2E.port}`;
const readyBy = Date.now() + 30_000;
while (!whatsappPort || !(await coreOwnsHome(coreUrl, fx.home))) {
  if (Date.now() > readyBy || core.exitCode !== null) {
    console.error(`apx e2e: the sandbox core did not answer on ${E2E.port}; see ${path.join(dir, "core.log")}`);
    core.kill("SIGKILL");
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 100));
}
// Every agent answers with the fake model unless a test picks another.
await fetch(`http://127.0.0.1:${E2E.port}/rpc/models.set_config`, {
  method: "POST",
  headers: { "content-type": "application/json", "idempotency-key": "e2e-model" },
  body: JSON.stringify({ default: { model: "custom/fake-1", router: false } }),
});
// The specs cover the whole panel; a new install starts on the simple one, which 01-setup sees.
await fetch(`http://127.0.0.1:${E2E.port}/rpc/panel.set_mode`, {
  method: "POST",
  headers: { "content-type": "application/json", "idempotency-key": "e2e-panel-mode" },
  body: JSON.stringify({ mode: "advanced" }),
});
ready = true;
console.log(
  `apx e2e: core ${coreUrl} · control :${(control.address() as AddressInfo).port} · WhatsApp :${whatsappPort} · ${dir}`,
);

const coreGone = new Promise<void>((resolve) => {
  if (core.exitCode !== null || core.signalCode !== null) resolve();
  else core.once("exit", () => resolve());
});
// Only once the core has exited: it writes in the sandbox until then.
const removeSandbox = async () => {
  if (keep) return;
  await removeDir(dir, 3_000).catch((err: Error) => console.error(`apx e2e: could not remove ${dir}: ${err.message}`));
};
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  // A server that will not close (a connection held open) never keeps the sandbox's ports, nor its folder, past this.
  setTimeout(() => {
    core.kill("SIGKILL");
    void Promise.race([coreGone, new Promise((r) => setTimeout(r, 2_000))])
      .then(removeSandbox)
      .finally(() => process.exit(1));
  }, 5_000).unref();
  core.kill("SIGTERM");
  await Promise.all([
    coreGone,
    llm.close(),
    tg.close(),
    google.close(),
    localApp.close(),
    new Promise((r) => control.close(r)),
    new Promise((r) => service.close(r)),
  ]);
  await removeSandbox();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// Playwright holds this end of the pipe: when its run ends in any way, even killed, the sandbox stops with it.
const stdin = fs.fstatSync(0);
if (stdin.isFIFO() || stdin.isSocket()) {
  process.stdin.on("end", stop);
  process.stdin.resume();
}
core.on("exit", (code) => {
  if (code) console.error(`apx e2e: the core stopped (${code}); see ${path.join(dir, "core.log")}`);
});
