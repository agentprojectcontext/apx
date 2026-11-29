import { Button, Dialog, Disclosure, Icons } from "@apx/ui";
import { useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { ExtensionTest } from "../resources/ExtensionTest.tsx";
import type { Item } from "../resources/extensionItems.ts";
import { IntegrationDetail } from "../resources/IncludedIntegration.tsx";
import { attempt, canReadExtensionAgain, ExtensionKeys, ExtensionRecovery } from "../resources/InstalledExtension.tsx";
import { ExtensionConfig } from "./ExtensionConfig.tsx";
import { ExtensionNotices } from "./ExtensionNotices.tsx";
import { useExtensionDraft } from "./useExtensionDraft.ts";

// An extension's settings, opened from ⋯ (or from its page's button when something is missing): an account's
// connection and the projects it is on in; an installed extension's settings, pages, keys and a way to try it.

const canTest = (e: NonNullable<Item["ext"]>) => e.enabled && Boolean(e.plugin?.context || e.mcp.length);

/** Something in the dialog waits for its Save button: options, keys or notices. */
const editable = (e: NonNullable<Item["ext"]>) => Boolean(e.settings.length || e.secrets.length || e.events?.length);

export function hasExtensionSettings(e: NonNullable<Item["ext"]>): boolean {
  return Boolean(
    e.settings.length ||
      e.pages.length ||
      e.secrets.length ||
      e.events?.length ||
      canTest(e) ||
      canReadExtensionAgain(e),
  );
}

export function ItemSettings({
  item,
  onClose,
  onChanged,
}: {
  item: Item;
  onClose(): void;
  onChanged(): Promise<void>;
}) {
  const t = useT();
  const all = useData((s) => s.projects);
  const projects = all.filter((p) => p.path && p.registered !== false);
  const i = item.integration;
  const e = item.ext;
  const testable = e && canTest(e);
  const recoverable = e && canReadExtensionAgain(e);
  const draft = useExtensionDraft(e);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const ok = await draft.save();
    await onChanged();
    setSaving(false);
    if (!ok) return;
    notify(t("mkt.settingsSaved"), "info");
    onClose();
  };
  const toggle = async (id: string, project: string, on: boolean) => {
    await attempt(() => client.call("mcp.toggle", { project, server: id, on }), t);
    await onChanged();
  };
  return (
    <Dialog
      open
      size="lg"
      title={t("mkt.settingsOf", { name: item.name })}
      closeLabel={t("common.close")}
      onOpenChange={(o) => !o && onClose()}
      footer={
        e && editable(e) ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t(draft.dirty ? "common.cancel" : "common.close")}
            </Button>
            <Button disabled={!draft.dirty || !draft.valid} loading={saving} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
        )
      }
    >
      <div className="mkt-settings">
        {i && <IntegrationDetail i={i} projects={projects} onToggle={toggle} onChanged={onChanged} bare />}
        {e && <ExtensionConfig e={e} draft={draft} />}
        {e && <ExtensionKeys e={e} draft={draft} />}
        {e?.events?.length ? <ExtensionNotices item={e} draft={draft} /> : null}
        {e && (testable || recoverable) && (
          <Disclosure title={t("mkt.optionsAdvanced")} icon={<Icons.Settings size={16} />}>
            <div className="mkt-settings mkt-settings--advanced">
              {testable && <ExtensionTest e={e} />}
              {recoverable && <ExtensionRecovery e={e} onChanged={onChanged} />}
            </div>
          </Disclosure>
        )}
      </div>
    </Dialog>
  );
}
