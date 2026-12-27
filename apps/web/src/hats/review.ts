// The chat where the super-agent goes over every hat, beside the list: it starts by itself with what to look at, or
// waits for what the owner writes, and is put away when closed.
import { writeNext } from "../chat/composer/writeNext.ts";
import { createThread, send } from "../data/actions.ts";
import { client } from "../data/client.ts";
import { isPending, secretary } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { data } from "../data/state.ts";
import { t } from "../i18n/index.ts";

/** Opens it, with the first message sent or with the cursor in it (`mine`); undefined, and why, when it could not. */
export async function startReview(mine: boolean): Promise<string | undefined> {
  const agent = secretary(data.get().agents);
  if (!agent) return undefined;
  try {
    const { id } = await createThread({ agentId: agent.id, title: t("hats.reviewTitle") });
    if (mine) writeNext(id);
    else void send(id, t("hats.reviewAsk")).catch(() => undefined);
    return id;
  } catch (e) {
    notify(t("hats.error", { error: e instanceof Error ? e.message : String(e) }));
    return undefined;
  }
}

/** Closed from the list: archived, unless the agent is still at work in it. */
export function endReview(thread: string): void {
  if (isPending(data.get().threads[thread]?.state)) return;
  void client.call("threads.update", { thread, archived: true }).catch(() => undefined);
}
