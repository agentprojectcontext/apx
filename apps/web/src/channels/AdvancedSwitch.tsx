import { Switch } from "@apx/ui";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useT } from "../i18n/index.ts";

/** Whether an account's settings and the cards beside a chat show everything, as the person last left it. */
export const useAdvancedView = (): boolean => usePrefs((p) => p.channelView === "advanced");

/** Between the few things most people change and all of them; it is remembered, unless `onChange` is only for now. */
export function AdvancedSwitch({ on, onChange }: { on: boolean; onChange?(on: boolean): void }) {
  const t = useT();
  return (
    <Switch
      size="sm"
      className="chan__advanced"
      label={t("config.advanced")}
      checked={on}
      onCheckedChange={(next) => {
        setPrefs({ channelView: next ? "advanced" : "simple" });
        onChange?.(next);
      }}
    />
  );
}
