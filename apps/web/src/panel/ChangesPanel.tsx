import "../styles/panel-parts.css";
import type { Message, Result, Thread } from "@apx/protocol";
import { EmptyState, IconButton, Icons, SectionLabel, Select, Skeleton, Tooltip } from "@apx/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { client } from "../data/client.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { nav } from "../shell/nav.ts";
import { usePaneNav } from "../shell/paneScope.ts";
import { type ChangeRow, recordedChanges } from "./change-records.ts";
import { closeDiffTab, diffTabId, openDiffTab, useDiffTabs } from "./diffTabs.ts";
import { FileChange } from "./FileChange.tsx";
import { LIST_TAB, PanelTabs } from "./PanelTabs.tsx";
import { PanelHeader } from "./SidePanel.tsx";
import { WholeDiff } from "./WholeDiff.tsx";
import type { Workspace } from "./workspace.ts";

const EMPTY: Message[] = [];

/** One file list for recorded turns and the current repository, without nested summary cards. */
export function ChangesPanel({ thread, ws }: { thread: Thread; ws?: Workspace | undefined }) {
  const t = useT();
  const messages = useData((s) => s.messages[thread.id] ?? EMPTY);
  const [selection, setScope] = useState<"latest" | "all" | "folder">();
  const [changes, setChanges] = useState<Result<"files.changes">>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const threadId = thread.id;
  const busy = thread.state !== "idle";
  const hasFolder = Boolean(ws);
  const load = useCallback(async () => {
    if (!hasFolder) return;
    try {
      setChanges(await client.call("files.changes", { thread: threadId }));
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setVersion((v) => v + 1);
  }, [threadId, hasFolder]);
  const records = useMemo(
    () => recordedChanges(messages, thread.id, selection === "all" ? "all" : "latest"),
    [messages, thread.id, selection],
  );
  const scope = selection ?? (records.length || !hasFolder ? "latest" : "folder");
  // A file picked in the chat: shown open, from every turn when the last one did not change it.
  const asked = usePaneNav((s) => s.panelFile);
  const [focus, setFocus] = useState<{ key: string }>();
  // Files opened whole, each in its tab; the list chip shows them all with a quick look at each.
  const opened = useDiffTabs(threadId);
  const [active, setActive] = useState(LIST_TAB);
  const shown = opened.find((r) => diffTabId(r) === active);
  const openWhole = (row: ChangeRow) => {
    openDiffTab(threadId, row);
    setActive(diffTabId(row));
  };
  useEffect(() => {
    if (!asked) return;
    setActive(LIST_TAB);
    const key = `${asked.cwd}\0${asked.path}`;
    const latest = recordedChanges(messages, threadId, "latest");
    setScope(latest.some((r) => `${r.cwd}\0${r.file.path}` === key) ? "latest" : "all");
    setFocus({ key });
    nav.set({ panelFile: undefined });
  }, [asked, messages, threadId]);
  useEffect(() => {
    if (scope === "folder" && !busy) void load();
  }, [scope, busy, load]);
  const rows: ChangeRow[] =
    scope === "folder"
      ? (changes?.files ?? []).map((file) => ({ file, cwd: changes?.cwd ?? "", message: "", part: 0, scratch: false }))
      : records;
  const owned = rows.filter((r) => !r.scratch);
  const scratch = rows.filter((r) => r.scratch);
  const list = (items: ChangeRow[]) => (
    <ul className="wchanges__list">
      {items.map((row) => (
        <FileChange
          key={`${row.cwd}:${row.file.path}:${row.message}:${row.part}:${version}`}
          thread={thread.id}
          row={row}
          focus={focus?.key === `${row.cwd}\0${row.file.path}` ? focus : undefined}
          onOpen={openWhole}
        />
      ))}
    </ul>
  );
  const totals = rows.reduce(
    (n, { file }) => ({ added: n.added + (file.added ?? 0), removed: n.removed + (file.removed ?? 0) }),
    { added: 0, removed: 0 },
  );
  return (
    <>
      <PanelHeader kind="changes">
        <PanelTabs
          label={t("panel.changes")}
          list={t("panelTabs.files", { n: rows.length })}
          tabs={opened.map((r) => ({
            id: diffTabId(r),
            label: r.file.path.split("/").at(-1) ?? r.file.path,
            icon: <Icons.FileDiff size={12} />,
          }))}
          value={shown ? active : LIST_TAB}
          onSelect={setActive}
          onClose={(id) => {
            const left = closeDiffTab(threadId, id);
            if (id === active) setActive(left.length ? diffTabId(left[left.length - 1] as ChangeRow) : LIST_TAB);
          }}
        />
      </PanelHeader>
      {shown ? (
        <WholeDiff key={active} thread={threadId} row={shown} />
      ) : (
        <div className="sidepanel__body wchanges">
          <div className="wchanges__bar">
            <Select
              label={t("changes.scope")}
              size="sm"
              className="wchanges__scope"
              value={scope}
              onValueChange={(v) => v && setScope(v as typeof scope)}
              options={[
                { value: "latest", label: t("changes.latest") },
                { value: "all", label: t("changes.all") },
                ...(ws ? [{ value: "folder", label: t("changes.folder") }] : []),
              ]}
            />
            <span className="wchanges__spacer" />
            {!!rows.length && (
              <span className="wchanges__stat">
                <span className="wchanges__add">+{totals.added}</span>{" "}
                <span className="wchanges__del">−{totals.removed}</span>
              </span>
            )}
            {scope === "folder" && (
              <IconButton
                size="sm"
                label={t("changes.refresh")}
                icon={<Icons.RefreshCw size={14} />}
                onClick={() => void load()}
              />
            )}
          </div>
          {scope === "folder" && error ? (
            <p className="wchanges__error">{error}</p>
          ) : scope === "folder" && !changes ? (
            <Skeleton className="wchanges__loading" />
          ) : scope === "folder" && !changes?.git ? (
            <EmptyState icon={<Icons.FileDiff />} title={t("changes.noGit")}>
              {t("changes.noGitBody")}
            </EmptyState>
          ) : !rows.length ? (
            <EmptyState
              icon={<Icons.FileDiff />}
              title={t(scope === "folder" ? "changes.none" : "changes.reportedEmpty")}
            />
          ) : (
            <>
              {!!owned.length && list(owned)}
              {!!scratch.length && (
                <section className="wchanges__scratch" aria-label={t("changes.scratch")}>
                  <SectionLabel>{t("changes.scratch")}</SectionLabel>
                  <Tooltip content={scratch[0]?.cwd}>
                    <p className="wchanges__hint">{t("changes.scratchHint")}</p>
                  </Tooltip>
                  {list(scratch)}
                </section>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
