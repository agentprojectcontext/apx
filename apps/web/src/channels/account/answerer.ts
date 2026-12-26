// Who answers an account while its settings or a contact's card are open: who did when they were opened, and what the
// owner just changed, so it can be put back.
import type { ChannelInfo, Params, Result } from "@apx/protocol";
import { errText, loadChannels, setChannels } from "../../data/channels.ts";
import { client } from "../../data/client.ts";
import { createStore, useSlice } from "../../data/createStore.ts";
import { notify } from "../../data/notices.ts";
import { t } from "../../i18n/index.ts";

/** An agent just left with an account, or with some of its people, and who answered before. */
export type Changed = { agent: string; people: string[]; before: Result<"channels.answerer">["before"] };
type Before = Pick<ChannelInfo, "contacts_agent_id" | "agent_id" | "owner_only">;

const store = createStore<{ opened: Record<string, Before>; changed: Record<string, Changed> }>({
  opened: {},
  changed: {},
});

export const useOpenedWith = (channel: string): Before | undefined => useSlice(store, (s) => s.opened[channel]);
export const useChanged = (channel: string): Changed | undefined => useSlice(store, (s) => s.changed[channel]);

/** Remembers who answers as the settings open. */
export const openedWith = ({ id, agent_id, contacts_agent_id, owner_only }: ChannelInfo): void =>
  store.set((s) => ({ opened: { ...s.opened, [id]: { agent_id, contacts_agent_id, owner_only } } }));

/** Closed: what was changed stays so. */
export const forgetChanges = (channel: string): void =>
  store.set((s) => {
    const { [channel]: _o, ...opened } = s.opened;
    const { [channel]: _c, ...changed } = s.changed;
    return { opened, changed };
  });

/** Leaves the account, or only `people`, to an agent the owner has or a new one; what was done, or undefined. */
export async function leaveTo(p: Params<"channels.answerer">): Promise<Changed | undefined> {
  try {
    const r = await client.call("channels.answerer", p);
    setChannels({ channels: r.channels });
    if (p.people) await loadChannels();
    const changed: Changed = { agent: r.agent, people: p.people ?? [], before: r.before };
    store.set((s) => ({ changed: { ...s.changed, [p.id]: changed } }));
    return changed;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

/** Back to who answered before. */
export async function putBack(id: string, { agent, before }: Changed): Promise<boolean> {
  try {
    const r = await client.call("channels.answerer_back", { id, agent, before });
    setChannels({ channels: r.channels });
    await loadChannels();
    store.set((s) => {
      const { [id]: _c, ...changed } = s.changed;
      return { changed };
    });
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}
