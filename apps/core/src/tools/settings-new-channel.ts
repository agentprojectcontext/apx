// apx_settings, a new account of a chat app: connected with a key the owner saved as a variable, which the agent names
// and never reads, then who answers there. Each waits on the owner's card (DECISIONS.md#d-360).
import type { ChannelEmail, ChannelInfo } from "@apx/protocol";
import { isUnfinished } from "../channels/accounts.ts";
import { CHANNEL_CATALOG } from "../channels/catalog.ts";
import { namedKeys } from "../channels/stored-sign-in.ts";
import { keyLike } from "../log.ts";
import { splitSecretName } from "../secrets.ts";
import { inlineName } from "./result.ts";
import { agentName, type Params, quoted, type Setting, type SettingsDeps, str } from "./settings-kit.ts";

/** How long the account has to connect before the agent is told it still is trying. */
const CONNECT_MS = 25_000;
const LOOK_MS = 500;
/** Linked by the owner on the spot: a code scanned with their phone, their Mac's own Messages. */
const BY_HAND = new Set(["whatsapp", "imessage"]);
/** Their sign-in may hold no key at all: an address and a number, an address and a topic. */
const KEYLESS = new Set(["signal", "ntfy", "irc"]);

const appOf = (type: unknown) =>
  CHANNEL_CATALOG[str(type) as keyof typeof CHANNEL_CATALOG]?.label ?? inlineName(str(type));
const where = (p: Params) => {
  const mail = p.email as Partial<ChannelEmail> | undefined;
  return mail
    ? `${inlineName(str(mail.imap?.host))} and ${inlineName(str(mail.smtp?.host))}`
    : `${appOf(p.type)}'s servers`;
};

/** What the new account's status is once it connected, failed or its time ran out. */
async function connected(id: string, look: () => Promise<ChannelInfo[]>): Promise<ChannelInfo | undefined> {
  const until = Date.now() + CONNECT_MS;
  for (;;) {
    const now = (await look()).find((c) => c.id === id);
    if (now?.status === "running" || now?.status === "error" || Date.now() > until) return now;
    await new Promise((r) => setTimeout(r, LOOK_MS));
  }
}

const accountOf = (d: SettingsDeps, id: unknown) => d.store.settings.read("channels").find((c) => c.id === id);

export const NEW_CHANNEL: Readonly<Record<string, Setting>> = {
  "channels.add": {
    does: "connect a new account of a chat app (type, label, email: its address and servers, token: its sign-in as secret://NAME, or secret://~PROJECT_ID/NAME for an exact project variable; never its value; an app that takes several parts has one on each line, in the order Channels › New channel asks for them). Instagram takes numeric Instagram account ID, app secret variable, verification token variable on separate lines, and optionally the access token variable that publishes replies. Then channels.finish. WhatsApp and iMessage are connected by the owner in Channels › New channel",
    asks: "card",
    named: ["token"],
    whole: true,
    says: (p, d) => {
      const at = inlineName(str((p.email as Params | undefined)?.address) || str(p.label));
      const keys = [...new Set(namedKeys(str(p.token)))].map((ref) => {
        const { project_id, name } = splitSecretName(ref);
        return project_id
          ? `${name} (${inlineName(d.store.projects.get(project_id)?.name ?? project_id)} · ${project_id})`
          : name;
      });
      return [
        `Connect a new ${appOf(p.type)} account${at ? `: ${at}` : ""}`,
        keys.length
          ? p.type === "instagram"
            ? `APX verifies Instagram webhooks locally using ${keys.join(", ")}. The agent does not see the values. Account: ${inlineName(str(p.token).split("\n")[0] ?? "")}`
            : `It signs in with ${keys.join(", ")}, sent to ${where(p)}. The agent does not see it.`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    },
    now: () => ({}),
    refuse: (p, d) => {
      if (BY_HAND.has(str(p.type)))
        return `${appOf(p.type)} is connected by the owner: send them to Channels › New channel`;
      if (p.type === "email" && !p.email) return "email needs the mailbox: email {address, imap, smtp}";
      const token = str(p.token);
      const names = namedKeys(token);
      const pasted = token.split("\n").some((line) => !line.trim().startsWith("secret://") && keyLike(line.trim()));
      if (pasted || (!names.length && !KEYLESS.has(str(p.type))))
        return "its sign-in goes as secret://NAME, a variable the owner saved in Resources › Variables, never as its value";
      if (token.split("\n").some((line) => line.trim().startsWith("secret://") && !namedKeys(line).length))
        return "invalid variable reference: use secret://NAME or secret://~PROJECT_ID/NAME";
      if (p.type === "instagram") {
        const [id, app, verify, access, extra] = token.split("\n");
        if (
          !/^\d{1,32}$/.test(id ?? "") ||
          !namedKeys(app ?? "").length ||
          !namedKeys(verify ?? "").length ||
          (access !== undefined && !namedKeys(access).length) ||
          extra !== undefined ||
          app?.trim() === verify?.trim()
        )
          return "Instagram needs an account ID and two distinct saved variables on separate lines, and may take a third with its access token";
      }
      for (const ref of names) {
        const { name, project_id } = splitSecretName(ref);
        const choices = d.variable?.(name);
        if (choices && !choices.includes(ref)) {
          if (!project_id && choices.length)
            return `Use the exact project reference for ${name}: ${choices.map((key) => `secret://${key}`).join(", ")}`;
          return `there is no variable named ${ref}: check the name and project in Resources › Variables`;
        }
      }
      return undefined;
    },
    owner: async (p, _d, call) => {
      const { id } = await call("channels.add", p as never);
      const now = await connected(id, async () => (await call("channels.list", {})).channels);
      const app = appOf(p.type);
      if (now?.status === "error") {
        // Nothing half made is left in the owner's channels.
        await call("channels.set", { id, channel: null });
        return `not connected: ${app} answered "${now.error ?? "an error"}". No account was left; check the address, the servers and the variable with the owner, then try again.`;
      }
      const state =
        now?.status === "running" ? "connected" : "added, still connecting (channels.list says when it is on)";
      return `${state}: id ${id}. Nobody but the owner is answered there yet: ask them who should answer, then channels.finish.`;
    },
  },
  "channels.finish": {
    does: "the last step of an account just added (id): line business (answers whoever writes) or personal (someone new waits for the owner), and answers {kind: nobody} only the owner, {kind: agent, agent} one that already answers people, or {kind: new, name, personality} one made for it",
    asks: "card",
    named: ["id", "line"],
    whole: true,
    says: (p, d) => {
      const a = (p.answers ?? {}) as Params;
      const who =
        a.kind === "agent"
          ? `${agentName(d.store, a.agent)} answers there`
          : a.kind === "new"
            ? `a new agent${a.name ? `, ${inlineName(str(a.name))},` : ""} answers there`
            : "nobody but you is answered there";
      return `Finish ${inlineName(accountOf(d, p.id)?.label ?? str(p.id))}, ${p.line === "business" ? "a business account" : "a personal account"}: ${who}`;
    },
    words: {
      answers: (v) => {
        const words = str((v as Params | undefined)?.personality);
        return words ? `How it is with them: ${quoted(words, 12_000)}` : "";
      },
    },
    refuse: (p, d) => {
      if (!accountOf(d, p.id)) return `no channel "${str(p.id)}"`;
      if (!isUnfinished(d.store, str(p.id))) return "it is set up already: change it with channels.set";
      return undefined;
    },
    shows: () => "saved; channels.list shows it now",
  },
};
