import { Switch } from "@apx/ui";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useT } from "../i18n/index.ts";

/** Whether an account's settings and the cards beside a chat show everything, as the person last left it. */
export const useAdvancedView = (): boolean => usePrefs((p) => p.channelView === "advanced");

/** Between the few things most people change and all of them; it is remembered, unless `onChange` is only for now. */
export function AdvancedSwitch({
  on,
  onChange,
  ask = (then) => then(),
}: {
  on: boolean;
  onChange?(on: boolean): void;
  /** Runs it at once, or after the owner says what to do with something not saved. */
  ask?(then: () => void): void;
}) {
  const t = useT();
  return (
    <Switch
      size="sm"
      className="chan__advanced"
      label={t("config.advanced")}
      checked={on}
      onCheckedChange={(next) =>
        ask(() => {
          setPrefs({ channelView: next ? "advanced" : "simple" });
          onChange?.(next);
        })
      }
    />
  );
}
