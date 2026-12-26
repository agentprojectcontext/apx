// The chat that sets up how an account answers people, and the owner's button on what the agent shows there
// (DECISIONS.md#d-347).
import type { ChannelPlan } from "@apx/protocol";
import { t } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { setChannels } from "./channels.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { data, upsertMessage } from "./state.ts";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Opens it: the one there is, or a new one with whoever answers there now. */
export async function openSetup(channel: string): Promise<void> {
  try {
    const { thread } = await client.call("channels.setup", { id: channel });
    go.closeChannelDialogs();
    go.inboxThread(thread);
  } catch (e) {
    notify(t("error.channels", { error: words(e) }));
  }
}

/** Turns on what the card shows; the card says what stayed out. The reason when nothing was. */
export async function applyPlan(
  thread: string,
  message: string,
  plan: string,
  idem: string,
): Promise<string | undefined> {
  try {
    const r = await client.call("channels.setup.apply", { message, plan }, idem);
    setChannels({ channels: r.channels });
    showPlan(thread, message, r.part);
    return undefined;
  } catch (e) {
    return words(e);
  }
}

function showPlan(thread: string, id: string, part: ChannelPlan): void {
  data.set((s) => {
    const message = s.messages[thread]?.find((m) => m.id === id);
    if (!message) return {};
    const parts = message.parts.map((p) => (p.type === "channel_plan" && p.plan_id === part.plan_id ? part : p));
    return { messages: { ...s.messages, [thread]: upsertMessage(s.messages[thread], { ...message, parts }) } };
  });
}
