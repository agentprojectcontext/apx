import { Button, Dialog, Tabs } from "@apx/ui";
import { type ReactNode, useState } from "react";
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

// The same settings for every kind, opened from its page: General (its options, notices, where it is used),
// Connection (its sign-in, account or keys) and Advanced (trying it, reading it again), as tabs when more than one has
// something.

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
  connection,
  onClose,
  onChanged,
}: {
  item: Item;
  /** Its sign-in, when it has one: where it stands, with signing in or disconnecting right there. */
  connection?: ReactNode;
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
      <SettingsTabs
        general={
          (i || (e && (e.settings.length || e.pages.length || e.events?.length))) && (
            <div className="mkt-settings">
              {i && (
                <IntegrationDetail i={i} projects={projects} onToggle={toggle} onChanged={onChanged} part="usage" />
              )}
              {e && <ExtensionConfig e={e} draft={draft} />}
              {e?.events?.length ? <ExtensionNotices item={e} draft={draft} /> : null}
            </div>
          )
        }
        connection={
          (i || connection || e?.secrets.length) && (
            <div className="mkt-settings">
              {i && (
                <IntegrationDetail i={i} projects={projects} onToggle={toggle} onChanged={onChanged} part="account" />
              )}
              {connection}
              {e && <ExtensionKeys e={e} draft={draft} />}
            </div>
          )
        }
        advanced={
          e &&
          (testable || recoverable) && (
            <div className="mkt-settings">
              {testable && <ExtensionTest e={e} />}
              {recoverable && <ExtensionRecovery e={e} onChanged={onChanged} />}
            </div>
          )
        }
      />
    </Dialog>
  );
}

/** Tabs for the parts that have something, always in the same order; the one part alone, without tabs. */
function SettingsTabs(parts: { general: ReactNode; connection: ReactNode; advanced: ReactNode }) {
  const t = useT();
  const items = [
    { value: "general", label: t("mkt.tabGeneral"), content: parts.general },
    { value: "connection", label: t("mkt.connection.title"), content: parts.connection },
    { value: "advanced", label: t("mkt.tabAdvanced"), content: parts.advanced },
  ].filter((p) => Boolean(p.content));
  if (items.length < 2) return items[0]?.content ?? null;
  return <Tabs variant="underline" className="mkt-settings__tabs" items={items} />;
}
