import type { Agent } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import { Icons, type MenuEntry } from "@apx/ui";
import { HatMark } from "../common/Hats.tsx";
import type { T } from "../i18n/index.ts";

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
