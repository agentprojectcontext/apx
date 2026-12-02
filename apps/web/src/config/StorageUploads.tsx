import type { OldUploads } from "@apx/protocol";
import { Button, Icons, SettingRow, Skeleton, Switch } from "@apx/ui";
import { useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { size } from "../data/usageModel.ts";
import { useT } from "../i18n/index.ts";

const MB = 1048576;
const human = (bytes: number) => (bytes > 0 && bytes < MB ? "< 1 MB" : size(bytes / MB));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings › Storage: received files past 90 days that nothing uses, removed in one click or every day by themselves.
 * The count is the one the daily removal acts on.
 */
export function StorageUploads({
  uploads,
  onDone,
}: {
  uploads: OldUploads | undefined;
  onDone: () => Promise<void> | void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState<boolean>();
  const on = auto ?? uploads?.auto ?? true;

  const clear = async () => {
    setBusy(true);
    try {
      const r = await client.call("storage.uploads.clear", {});
      notify(t("storage.freed", { size: human(r.freed_bytes) }), "info");
      await onDone();
    } catch (e) {
      notify(t("storage.failed", { error: message(e) }));
    } finally {
      setBusy(false);
    }
  };
  const turn = async (next: boolean) => {
    setAuto(next);
    try {
      setAuto((await client.call("storage.uploads.auto", { on: next })).on);
    } catch (e) {
      setAuto(!next);
      notify(t("storage.uploads.autoFailed", { error: message(e) }));
    }
  };

  return (
    <div className="storage-uploads" data-testid="storage-uploads">
      <SettingRow
        title={t("storage.uploads.title", { n: uploads?.days ?? 90 })}
        description={
          uploads && uploads.kept > 0
            ? t("storage.uploads.kept", { n: uploads.kept, size: human(uploads.kept_bytes) })
            : t("storage.uploads.hint")
        }
      >
        {!uploads ? (
          <Skeleton width={120} height={28} shape="block" />
        ) : (
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Icons.Trash2 size={14} />}
            disabled={uploads.files === 0}
            loading={busy}
            onClick={() => void clear()}
          >
            {uploads.files > 0 ? t("storage.old.cta", { size: human(uploads.files_bytes) }) : t("storage.nothing")}
          </Button>
        )}
      </SettingRow>
      <Switch
        size="sm"
        checked={on}
        disabled={!uploads}
        onCheckedChange={(next) => void turn(next)}
        label={t("storage.uploads.auto")}
        description={t("storage.uploads.autoHint")}
      />
    </div>
  );
}
