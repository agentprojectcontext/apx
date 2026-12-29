import "../../styles/folder-chip.css";
import type { Thread } from "@apx/protocol";
import { Button, Dialog, Field, Icons, Input, Menu, type MenuEntry } from "@apx/ui";
import { useState } from "react";
import { client } from "../../data/client.ts";
import { coreOnThisComputer, type FileWhere, revealFile } from "../../data/files.ts";
import { notify } from "../../data/notices.ts";
import { updateProject } from "../../data/projects.ts";
import { useData } from "../../data/state.ts";
import { updateThread } from "../../data/threadAdmin.ts";
import { useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const lastOf = (p: string) => p.split(/[/\\]/).filter(Boolean).at(-1) ?? p;

/** Chats the owner may point at another folder; Home and what was delegated keep theirs. */
const MOVES = new Set<Thread["kind"]>(["loose", "agent", "code"]);

/**
 * The folder the chat works in, under the composer: show it, copy where it is, open a terminal there, work in another
 * one, or give the project one more to read. `made`: the chat once it exists; until then it shows its project's.
 */
export function FolderChip({ thread, made }: { thread: Thread; made: string | undefined }) {
  const t = useT();
  const project = useData((s) => s.projects.find((p) => p.id === thread.project_id));
  const offline = useData((s) => s.connection !== "online");
  const [asking, setAsking] = useState<"change" | "add">();
  const own = thread.cwd ?? (project?.path && project.present ? project.path : undefined);
  const where: FileWhere = made ? { thread: made } : project ? { project: project.id } : { base: true };

  const copy = async () => {
    try {
      const path = own ?? (await client.call("files.tree", where)).root;
      await navigator.clipboard.writeText(path);
      notify(t("shared.copied"), "info");
    } catch (e) {
      notify(t("files.error", { error: errText(e) }));
    }
  };
  const terminal = async (id: string) => {
    try {
      go.terminal((await client.call("terminal.open", { thread: id, cols: 80, rows: 24 })).id);
    } catch (e) {
      notify(t("terminal.openFailed", { error: errText(e) }));
    }
  };

  const movable = made !== undefined && MOVES.has(thread.kind);
  const items: MenuEntry[] = [
    ...(coreOnThisComputer()
      ? ([
          {
            label: t("files.reveal"),
            icon: <Icons.FolderOpen size={14} />,
            onSelect: () => void revealFile(where, ""),
          },
          { type: "separator" },
        ] satisfies MenuEntry[])
      : []),
    { label: t("shared.copyPath"), icon: <Icons.Copy size={14} />, onSelect: () => void copy() },
    ...(movable
      ? [{ label: t("folder.change"), icon: <Icons.Folder size={14} />, onSelect: () => setAsking("change") }]
      : []),
    ...(movable && thread.kind !== "code" && thread.cwd
      ? [
          {
            label: t("folder.reset"),
            icon: <Icons.RotateCcw size={14} />,
            onSelect: () => void updateThread(thread.id, { write: null }),
          },
        ]
      : []),
    ...(project
      ? [{ label: t("folder.add"), icon: <Icons.FolderPlus size={14} />, onSelect: () => setAsking("add") }]
      : []),
    ...(made
      ? ([
          { type: "separator" },
          { label: t("folder.terminal"), icon: <Icons.Terminal size={14} />, onSelect: () => void terminal(made) },
        ] satisfies MenuEntry[])
      : []),
  ];
  const name = own ? lastOf(own) : t("files.workFolder");
  return (
    <>
      <Menu
        side="top"
        align="start"
        items={items}
        trigger={
          <Button
            variant="ghost"
            size="sm"
            className="folderchip"
            aria-label={t("folder.of", { name })}
            title={name}
            leadingIcon={<Icons.Folder size={14} />}
            disabled={offline}
          >
            <span className="folderchip__name">{name}</span>
          </Button>
        }
      />
      {asking && (
        <FolderDialog
          title={t(asking === "change" ? "folder.changeTitle" : "folder.addTitle")}
          body={
            asking === "change"
              ? t(thread.kind === "code" ? "folder.changeCode" : "folder.changeBody")
              : t("folder.addBody", { project: project?.name ?? "" })
          }
          action={t(asking === "change" ? "folder.changeDo" : "folder.addDo")}
          onClose={() => setAsking(undefined)}
          onPick={(path) =>
            asking === "change"
              ? updateThread(thread.id, { cwd: path })
              : project
                ? updateProject({
                    project: project.id,
                    read_only_folders: [...(project.read_only_folders ?? []), path],
                  }).then(Boolean)
                : Promise.resolve(false)
          }
        />
      )}
    </>
  );
}

/** Asks for one folder: typed, or picked in the desktop app. Stays open when the core refuses it (a notice says why). */
function FolderDialog(o: {
  title: string;
  body: string;
  action: string;
  onClose: () => void;
  onPick: (path: string) => Promise<boolean>;
}) {
  const t = useT();
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const dir = await window.apxDesktop?.pickFolder?.();
    if (dir) setPath(dir);
  };
  const save = async () => {
    if (!path.trim() || busy) return;
    setBusy(true);
    const done = await o.onPick(path.trim());
    setBusy(false);
    if (done) o.onClose();
  };
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(open) => !open && !busy && o.onClose()}
      title={o.title}
      description={o.body}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={o.onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!path.trim()} loading={busy} onClick={() => void save()}>
            {o.action}
          </Button>
        </>
      }
    >
      <Field label={t("folder.path")}>
        {(id) => (
          <div className="folderchip__row">
            <Input
              id={id}
              className="is-mono"
              placeholder="~/work/acme"
              value={path}
              onChange={(e) => setPath(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void save();
              }}
            />
            {window.apxDesktop?.pickFolder && (
              <Button variant="secondary" leadingIcon={<Icons.FolderOpen size={14} />} onClick={() => void pick()}>
                {t("folder.pick")}
              </Button>
            )}
          </div>
        )}
      </Field>
    </Dialog>
  );
}
