// Quick access: shortcuts the owner leaves at the end of the sidebar. The list itself (QuickAccess.tsx) loads late.
import { IconButton, Icons, type MenuEntry, Tooltip } from "@apx/ui";
import { prefs, setPrefs, usePrefs } from "../data/prefs.ts";
import { useT } from "../i18n/index.ts";

/** What a shortcut can lead to: `engine` is an outside CLI's sessions, `account` a channel's. */
export type QuickKind = "project" | "app" | "engine" | "account" | "chat" | "agent" | "hat" | "routine";

const keyOf = (kind: QuickKind, id: string) => `${kind}:${id}`;

export function toggleQuick(kind: QuickKind, id: string, on = !prefs.get().quick.includes(keyOf(kind, id))): void {
  const key = keyOf(kind, id);
  const rest = prefs.get().quick.filter((k) => k !== key);
  setPrefs({ quick: on ? [...rest, key] : rest });
}

function QuickWords({ of }: { of: string }) {
  const t = useT();
  return <>{t(usePrefs((s) => s.quick.includes(of)) ? "shortcuts.remove" : "shortcuts.add")}</>;
}

/**
 * "Add to quick access" / "Remove from quick access", for the menu of anything a shortcut can lead to. Its words follow
 * what is there now, so the menu's owner need not listen to anything. Put `QuickMark` where the thing itself shows.
 */
export const quickItem = (kind: QuickKind, id: string): MenuEntry => ({
  label: <QuickWords key="quick" of={keyOf(kind, id)} />,
  icon: <Icons.Pin fill="currentColor" />,
  onSelect: () => toggleQuick(kind, id),
});

/** The small pin on something that is in quick access; nothing while it is not. */
export function QuickMark({ kind, id }: { kind: QuickKind; id: string }) {
  const t = useT();
  if (!usePrefs((s) => s.quick.includes(keyOf(kind, id)))) return null;
  return (
    <Tooltip content={t("shortcuts.here")}>
      <span className="quickmark" role="img" aria-label={t("shortcuts.here")}>
        <Icons.Pin size={11} fill="currentColor" />
      </span>
    </Tooltip>
  );
}

/** The same for a window with no menu of its own: a pin among its header's buttons. */
export function QuickPin({ kind, id }: { kind: QuickKind; id: string }) {
  const t = useT();
  const on = usePrefs((s) => s.quick.includes(keyOf(kind, id)));
  return (
    <IconButton
      size="sm"
      label={t(on ? "shortcuts.remove" : "shortcuts.add")}
      icon={<Icons.Pin size={14} fill={on ? "currentColor" : "none"} />}
      onClick={() => toggleQuick(kind, id)}
    />
  );
}
