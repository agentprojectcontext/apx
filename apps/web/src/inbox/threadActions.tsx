// What can be done to a chat from its right-click menu (any Inbox view) or the chat header's "…" menu.
import type { Thread, WritePolicy } from "@apx/protocol";
import { Icons, type MenuEntry } from "@apx/ui";
import { compactThread, markRead } from "../data/actions.ts";
import { makeMySession } from "../data/promote.ts";
import { openDeleteDialog, openRenameDialog, updateThread } from "../data/threadAdmin.ts";
import { addPack, type T } from "../i18n/index.ts";
import { openChatBeside } from "../lazy.ts";
import { BREAKPOINTS } from "../shell/layout.ts";
import { go, nav, showsChat } from "../shell/nav.ts";
import { quickItem } from "../shell/quickItem.tsx";
import { splitChats } from "../shell/splitChats.ts";
import { MAX_CHAT_PANES } from "../shell/splitLayout.ts";
import { togglePick } from "./chatPicks.ts";
import type { ThreadMenuOptions } from "./useThreadMenu.ts";

// The menu's own words (threads pack) are there before it first shows.
await addPack("threads");

/** Why a chat cannot be archived or deleted (Home, a task's chat), or undefined when it can. */
function lockedBy(thread: Thread, t: T): string | undefined {
  if (thread.kind === "home") return t("thread.menu.homeLocked");
  if (thread.kind === "task") return t("thread.menu.taskLocked");
  return undefined;
}

const POLICIES: WritePolicy[] = ["ask", "auto", "read-only"];

function headerActions(thread: Thread, t: T, header: NonNullable<ThreadMenuOptions["header"]>): MenuEntry[] {
  return [
    ...(header.folder && ["loose", "agent", "code"].includes(thread.kind)
      ? [
          {
            type: "submenu" as const,
            label: t("chat.folder"),
            icon: <Icons.FolderCode size={14} />,
            items: [
              ...(thread.kind === "code"
                ? []
                : [
                    {
                      label: t("chat.folderOff"),
                      checked: !thread.write,
                      onSelect: () => void updateThread(thread.id, { write: null }),
                    },
                    { type: "separator" as const },
                  ]),
              ...POLICIES.map((write) => ({
                label: t(`write.${write}`),
                checked: thread.write === write,
                onSelect: () => void updateThread(thread.id, { write }),
              })),
            ],
          },
        ]
      : []),
    {
      label: t("chat.showTools"),
      icon: <Icons.Wrench size={14} />,
      checked: header.tools,
      keepOpen: true,
      onSelect: go.toggleTools,
    },
    ...(thread.kind === "group"
      ? []
      : [
          { label: t("chat.compact"), icon: <Icons.Layers size={14} />, onSelect: () => void compactThread(thread.id) },
        ]),
  ];
}

/** Pin, rename, archive, mark read, view its agent, then header-only actions and delete last. */
export function threadMenu(thread: Thread, o: ThreadMenuOptions): MenuEntry[] {
  const { t, agent } = o;
  const locked = lockedBy(thread, t);
  return [
    ...(showsChat(nav.get()) && nav.get().threadId && window.innerWidth >= BREAKPOINTS.compact
      ? [
          {
            label: t("chat.split.open"),
            icon: <Icons.Columns2 />,
            disabled: splitChats.get().panes.length >= MAX_CHAT_PANES && !splitChats.get().panes.includes(thread.id),
            onSelect: () => openChatBeside(thread.id),
          },
        ]
      : []),
    thread.pinned
      ? {
          label: t("thread.menu.unpin"),
          icon: <Icons.PinOff />,
          onSelect: () => void updateThread(thread.id, { pinned: false }),
        }
      : {
          label: t("thread.menu.pin"),
          icon: <Icons.Pin />,
          onSelect: () => void updateThread(thread.id, { pinned: true }),
        },
    quickItem("chat", thread.id),
    { label: t("thread.menu.rename"), icon: <Icons.Pencil />, onSelect: () => openRenameDialog(thread.id) },
    thread.archived
      ? {
          label: t("thread.menu.unarchive"),
          icon: <Icons.ArchiveRestore />,
          onSelect: () => void updateThread(thread.id, { archived: false }),
        }
      : {
          label: t("thread.menu.archive"),
          icon: <Icons.Archive />,
          disabled: !!locked,
          onSelect: () => void updateThread(thread.id, { archived: true }),
        },
    ...(o.header || locked
      ? []
      : [{ label: t("thread.menu.select"), icon: <Icons.ListChecks />, onSelect: () => togglePick(thread.id) }]),
    {
      label: t("thread.menu.markRead"),
      icon: <Icons.CheckCheck />,
      disabled: thread.unread === 0,
      onSelect: () => void markRead(thread.id),
    },
    ...(agent && !thread.engine
      ? [{ label: t("thread.menu.viewAgent"), icon: <Icons.Bot />, onSelect: () => go.agent(agent.id) }]
      : []),
    ...(thread.kind === "a2a" && thread.parent_id
      ? [
          {
            label: t("thread.menu.openParent"),
            icon: <Icons.Reply />,
            onSelect: () => go.thread(thread.parent_id as string),
          },
        ]
      : []),
    ...(thread.parent_id && !thread.moved_to
      ? [{ label: t("thread.promote"), icon: <Icons.UserRound />, onSelect: () => void makeMySession(thread.id) }]
      : []),
    ...(o.header ? headerActions(thread, t, o.header) : []),
    ...(o.extra ?? []),
    { type: "separator" },
    {
      label: t("thread.menu.delete"),
      icon: <Icons.Trash2 />,
      danger: true,
      disabled: !!locked,
      onSelect: () => openDeleteDialog([thread.id]),
    },
    ...(locked ? [{ type: "label" as const, label: locked }] : []),
  ];
}
