// The chat that sets up how an account answers people, and the owner's button on what the agent shows there
// (DECISIONS.md#d-347).
import { t } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { setChannels } from "./channels.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { showPlan } from "./planCard.ts";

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
