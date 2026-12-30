import type { Agent, Thread } from "@apx/protocol";
import { hatName, hatsOf } from "@apx/protocol/hat-place";
import { Icons, type MenuEntry } from "@apx/ui";
import { HatMark } from "../common/Hats.tsx";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import type { T } from "../i18n/index.ts";

/** The hat action is the same in the regular header and in a split view's More menu. */
export function chatHat(thread: Thread, former: Record<string, Agent>, agent: string, t: T) {
  const on = thread.hat ? former[thread.hat] : undefined;
  const hats = hatsOf(Object.values(former), thread.project_id);
  if (!thread.hat && !hats.length) return undefined;
  const name = !thread.hat ? t("team.hats.chat.none") : on ? hatName(on) : t("team.hats.chat.gone");
  const wear = (hat: string | null) =>
    void client
      .call("threads.hat", { thread: thread.id, hat })
      .catch(() => notify(t("team.hats.chat.error", { agent })));
  const items = hatEntries(t, { agent, hats, on: thread.hat, onPick: (h) => wear(h?.id ?? null) });
  return { name, look: on?.look, items, wear };
}

/** The hats a chat can go on with, and none, as rows of a menu: its header's and the composer's + (DECISIONS.md#d-322). */
export function hatEntries(
  t: T,
  o: { agent: string; hats: readonly Agent[]; on: string | undefined; onPick: (hat: Agent | null) => void },
): MenuEntry[] {
  return [
    { type: "label", label: t("team.hats.chat.works", { agent: o.agent }) },
    ...o.hats.map((h) => {
      const what = h.description || h.role;
      return {
        label: hatName(h),
        ...(what && what !== hatName(h) ? { description: what } : {}),
        icon: h.look && <HatMark look={h.look} size={24} />,
        checked: h.id === o.on,
        onSelect: () => h.id !== o.on && o.onPick(h),
      };
    }),
    ...(o.on
      ? ([
          { type: "separator" },
          { label: t("team.hats.chat.off"), icon: <Icons.X size={14} />, onSelect: () => o.onPick(null) },
        ] satisfies MenuEntry[])
      : []),
  ];
}
