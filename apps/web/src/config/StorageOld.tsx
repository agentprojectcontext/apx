import type { OldAge, OldAgeUsage, OldUploads } from "@apx/protocol";
import { Button, Checkbox, Dialog, Icons, SegmentedControl, SettingRow, Skeleton } from "@apx/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { size } from "../data/usageModel.ts";
import { useT } from "../i18n/index.ts";
import { StorageUploads } from "./StorageUploads.tsx";

const MB = 1048576;
const human = (bytes: number) => (bytes > 0 && bytes < MB ? "< 1 MB" : size(bytes / MB));
/** The ages the core counts (OLD_AGES in the protocol), kept here as types only so no schema code loads. */
const AGES: readonly OldAge[] = [30, 90, 180];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings › Storage: removes chat files and finished commands' output older than the age the owner picks, saying
 * first what each choice frees and what stays.
 */
export function StorageOld({ onDone, refresh = 0 }: { onDone: () => void; refresh?: number }) {
  const t = useT();
  const [ages, setAges] = useState<OldAgeUsage[]>();
  const [uploads, setUploads] = useState<OldUploads>();
  const [error, setError] = useState<string>();
  const [partial, setPartial] = useState(false);
  const [days, setDays] = useState<OldAge>(90);
  const [files, setFiles] = useState(true);
  const [jobs, setJobs] = useState(true);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await client.call("storage.old", {});
      setAges(result.ages);
      setUploads(result.uploads);
      setPartial(result.partial === true);
      setError(undefined);
    } catch (e) {
      setError(message(e));
    }
  }, []);
  const lastRefresh = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (lastRefresh.current === refresh) return;
    lastRefresh.current = refresh;
    void load();
  }, [load, refresh]);

  const age = ages?.find((a) => a.days === days);
  const bytes = age ? (files ? age.files_bytes : 0) + (jobs ? age.jobs_bytes : 0) : 0;
  const what = { files: files && (age?.files ?? 0) > 0, jobs: jobs && (age?.jobs ?? 0) > 0 };

  const run = async () => {
    setBusy(true);
    try {
      const r = await client.call("storage.old.clear", { days, files: what.files, jobs: what.jobs });
      notify(t("storage.freed", { size: human(r.freed_bytes) }), "info");
      setAsking(false);
      onDone();
      await load();
    } catch (e) {
      notify(t("storage.failed", { error: message(e) }));
    } finally {
      setBusy(false);
    }
  };

  const body = [
    what.files && t("storage.old.confirmFiles", { days, n: age?.files ?? 0, size: human(age?.files_bytes ?? 0) }),
    what.jobs && t("storage.old.confirmJobs", { days, n: age?.jobs ?? 0, size: human(age?.jobs_bytes ?? 0) }),
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className="storage-old" data-testid="storage-old">
      <StorageUploads
        uploads={uploads}
        onDone={async () => {
          onDone();
          await load();
        }}
      />
      <SettingRow title={t("storage.old.title")} description={t("storage.old.hint")}>
        <SegmentedControl
          label={t("storage.old.age")}
          value={String(days)}
          onValueChange={(v) => setDays(Number(v) as OldAge)}
          options={AGES.map((d) => ({ value: String(d), label: t("storage.old.days", { n: d }) }))}
        />
      </SettingRow>
      {error && (
        <p className="usage__error" role="alert">
          {t("storage.unavailable", { error })}
        </p>
      )}
      {partial && <p role="status">{t("storage.old.partial")}</p>}
      {!age ? (
        error ? null : (
          <Skeleton height={88} shape="block" />
        )
      ) : (
        <div className="storage-old__choices">
          <Checkbox
            checked={files}
            disabled={age.files === 0}
            onCheckedChange={setFiles}
            label={
              age.files
                ? t("storage.old.files", { size: human(age.files_bytes), n: age.files })
                : t("storage.old.filesNone")
            }
            description={
              age.kept > 0
                ? t("storage.old.filesKept", { n: age.kept, size: human(age.kept_bytes) })
                : t("storage.old.filesHint")
            }
          />
          <Checkbox
            checked={jobs}
            disabled={age.jobs === 0}
            onCheckedChange={setJobs}
            label={
              age.jobs
                ? t("storage.old.jobs", { size: human(age.jobs_bytes), n: age.jobs })
                : t(partial ? "storage.old.jobsNonePartial" : "storage.old.jobsNone")
            }
            description={t("storage.old.jobsHint")}
          />
          <div className="storage-old__action">
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Icons.Trash2 size={14} />}
              disabled={!!error || (!what.files && !what.jobs)}
              loading={busy}
              onClick={() => setAsking(true)}
            >
              {what.files || what.jobs
                ? t("storage.old.cta", { size: human(bytes) })
                : t(partial ? "storage.old.noneFound" : "storage.nothing")}
            </Button>
          </div>
        </div>
      )}
      {asking && (
        <Dialog
          open
          title={t("storage.old.confirmTitle", { n: days })}
          description={`${body} ${t(what.files ? "storage.old.confirmStays" : "storage.old.confirmJobsStays")}${partial ? ` ${t("storage.old.partial")}` : ""}`}
          onOpenChange={(open) => !open && !busy && setAsking(false)}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setAsking(false)}>
                {t("common.cancel")}
              </Button>
              <Button variant="danger" loading={busy} onClick={() => void run()}>
                {t("storage.old.remove")}
              </Button>
            </>
          }
        />
      )}
    </section>
  );
}
