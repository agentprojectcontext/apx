import { Switch } from "@apx/ui";
import { useEffect } from "react";
import { createStore, useSlice } from "../data/createStore.ts";
import { useT } from "../i18n/index.ts";

const view = createStore({ advanced: false });

/** Whether an account's settings and the cards beside a chat show everything: only while the person has it so. */
export const useAdvancedView = (): boolean => useSlice(view, (s) => s.advanced);
export const setAdvancedView = (advanced: boolean): void => view.set({ advanced });

/** What is opened starts on the few things most people change, however the last one was left. */
export function useStartsSimple(): void {
  useEffect(() => () => setAdvancedView(false), []);
}

/** Between the few things most people change and all of them. */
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
          setAdvancedView(next);
          onChange?.(next);
        })
      }
    />
  );
}
