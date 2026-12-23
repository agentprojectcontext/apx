import type { Result } from "@apx/protocol";
import { folderFile } from "@apx/protocol/folder-file";
import { Button, Icons, SegmentedControl } from "@apx/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { momentLabel } from "../common/format.ts";
import { client } from "../data/client.ts";
import type { ProjectEntry } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { useT } from "../i18n/index.ts";
import { nav, useNav } from "../shell/nav.ts";
import { OverviewCard } from "./OverviewCards.tsx";

type File = Result<"projects.folder_versions">["files"][number];
type Keep = "apx" | "apc";

const newer = (f: File): Keep => (f.apc.at > f.apx.at ? "apc" : "apx");
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Shown while a project's `.apc/` could not be moved to `.apx/` by itself: with two versions of a file, which one stays;
 * stopped by anything else, one press tries again.
 */
export function AgentFolderCard({ project }: { project: ProjectEntry }) {
  const t = useT();
  const [files, setFiles] = useState<File[]>();
  const box = useRef<HTMLDivElement>(null);
  const waits = Boolean(project.legacyFolder);
  const asked = useNav((s) => s.focus === `agent-folder:${project.id}`);
  const load = useCallback(
    () =>
      client.call("projects.folder_versions", { project: project.id }).then(
        (r) => setFiles(r.files),
        () => setFiles([]),
      ),
    [project.id],
  );
  useEffect(() => {
    if (waits) void load();
    else setFiles(undefined);
  }, [waits, load]);
  const ready = Boolean(files);
  useEffect(() => {
    if (!asked || (waits && !ready)) return;
    box.current?.scrollIntoView({ block: "center" });
    nav.set({ focus: undefined });
  }, [asked, waits, ready]);
  if (!waits || !files) return null;
  return (
    <div ref={box}>
      {files.length ? (
        <PickVersions key={files.map((f) => f.path).join()} project={project.id} files={files} reload={load} />
      ) : (
        <OverviewCard title={t("folder.title")} mark>
          <RetryMove project={project.id} reload={load} />
        </OverviewCard>
      )}
    </div>
  );
}

function RetryMove({ project, reload }: { project: string; reload: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const move = async () => {
    setBusy(true);
    try {
      const r = await client.call("projects.move_folder", { project });
      if (r.done) notify(t(r.kept.length ? "folder.kept" : "folder.moved"), "info");
      else await reload();
    } catch (e) {
      notify(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="projside__helper">
      <p className="projside__hint">{t("folder.body")}</p>
      <Button
        size="sm"
        variant="secondary"
        leadingIcon={<Icons.RefreshCw size={14} />}
        loading={busy}
        onClick={() => void move()}
      >
        {t("folder.move")}
      </Button>
    </div>
  );
}

function PickVersions(props: { project: string; files: File[]; reload: () => Promise<void> }) {
  const { project, files, reload } = props;
  const t = useT();
  const [picks, setPicks] = useState<Record<string, Keep>>({});
  const [busy, setBusy] = useState(false);
  const pick = (f: File) => picks[f.path] ?? newer(f);
  const save = async () => {
    setBusy(true);
    try {
      const r = await client.call("projects.keep_versions", {
        project,
        files: files.map((f) => ({ path: f.path, keep: pick(f) })),
      });
      notify(t("folder.settled", { where: r.saved_in }), "info");
    } catch (e) {
      notify(errText(e), "error");
      setBusy(false);
      // What it holds may have changed since the card was drawn.
      await reload();
    }
  };
  const side = (f: File, which: Keep) => {
    const label = t(which === "apx" ? "folder.inUse" : "folder.before");
    return newer(f) === which ? t("folder.newer", { label }) : label;
  };
  return (
    <OverviewCard title={t("folder.pickTitle")} mark>
      <div className="projside__helper">
        <p className="projside__hint">{t("folder.pickBody")}</p>
        <ul className="projside__versions">
          {files.map((f) => {
            const file = folderFile(f.path);
            const name =
              file.is === "agent"
                ? t("folder.agent", { name: file.name })
                : file.is === "file"
                  ? f.path
                  : t(file.is === "settings" ? "folder.settings" : "folder.memory");
            return (
              <li key={f.path}>
                <span className="projside__version">
                  <span>{name}</span>
                  <span className="projside__hint">
                    {t("folder.dates", { inUse: momentLabel(f.apx.at), before: momentLabel(f.apc.at) })}
                  </span>
                </span>
                <SegmentedControl
                  size="sm"
                  label={t("folder.which", { name })}
                  value={pick(f)}
                  onValueChange={(v) => setPicks((p) => ({ ...p, [f.path]: v as Keep }))}
                  options={[
                    { value: "apx", label: side(f, "apx") },
                    { value: "apc", label: side(f, "apc") },
                  ]}
                />
              </li>
            );
          })}
        </ul>
        <Button size="sm" loading={busy} onClick={() => void save()}>
          {t("folder.keep")}
        </Button>
      </div>
    </OverviewCard>
  );
}
