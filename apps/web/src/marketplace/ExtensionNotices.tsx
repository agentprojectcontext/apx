import type { ExtensionInfo } from "@apx/protocol";
import { Checkbox, Field, Input, Select } from "@apx/ui";
import { TimezoneSelect } from "../common/pickers/LocaleSelect.tsx";
import { useT } from "../i18n/index.ts";
import type { ExtensionDraft } from "./useExtensionDraft.ts";

/** Where the extension's notices go and when they wait; saved with the rest of its settings. Off until chosen. */
export function ExtensionNotices({ item, draft }: { item: ExtensionInfo; draft: ExtensionDraft }) {
  const t = useT();
  const { state, draft: d, targets, sourceError } = draft.notices;
  const busy = draft.busy;
  const set = draft.setNotice;
  return (
    <section className="mkt-settings__sec">
      <h3 className="mkt-settings__title">{t("market.events.title")}</h3>
      <p className="mkt-settings__hint">{t("market.events.help")}</p>
      {!item.enabled && <p className="mkt-settings__hint">{t("market.events.connect")}</p>}
      {state === "loading" && (
        <p className="mkt-settings__hint" role="status">
          {t("market.events.loading")}
        </p>
      )}
      {state === "failed" && <p role="alert">{t("market.events.error")}</p>}
      {d && (
        <>
          <Checkbox
            label={t("market.events.enable")}
            checked={d.enabled}
            onCheckedChange={(v) => set({ enabled: v })}
            disabled={busy || !item.enabled || !targets.length}
          />
          {d.enabled && (
            <>
              <Field label={t("market.events.destination")}>
                <Select
                  label={t("market.events.destination")}
                  value={d.thread}
                  onValueChange={(v) => v && set({ thread: v })}
                  disabled={busy}
                  options={targets.map((target) => ({
                    value: target.id,
                    label: target.id === "home" ? t("market.events.home") : target.title || t("market.events.untitled"),
                  }))}
                />
              </Field>
              <Checkbox
                label={t("market.events.quiet")}
                checked={d.quiet}
                onCheckedChange={(v) => set({ quiet: v })}
                disabled={busy}
              />
              {d.quiet && (
                <div className="mkt-settings__quiet">
                  <Field label={t("market.events.from")}>
                    {(id) => (
                      <Input
                        id={id}
                        type="time"
                        value={d.start}
                        onChange={(e) => set({ start: e.target.value })}
                        disabled={busy}
                      />
                    )}
                  </Field>
                  <Field label={t("market.events.to")}>
                    {(id) => (
                      <Input
                        id={id}
                        type="time"
                        value={d.end}
                        onChange={(e) => set({ end: e.target.value })}
                        disabled={busy}
                      />
                    )}
                  </Field>
                  <Field label={t("market.events.zone")}>
                    <TimezoneSelect
                      label={t("market.events.zone")}
                      value={d.zone}
                      onChange={(value) => set({ zone: value || Intl.DateTimeFormat().resolvedOptions().timeZone })}
                      disabled={busy}
                    />
                  </Field>
                </div>
              )}
            </>
          )}
          {sourceError && (
            <p className="mkt-settings__hint" role="status">
              {t("market.events.sourceError")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
