import { ContextMenu, Icons, type MenuEntry } from "@apx/ui";
import type { ReactNode } from "react";
import { useSidebarMenu } from "./sidebarParts.ts";

/** A list in sight under the sidebar's menu (recent chats, quick access): its title folds it. */
export function SidebarList({
  title,
  action,
  menu = [],
  folded,
  onToggle,
  children,
}: {
  title: string;
  action?: ReactNode;
  /** The list's own actions ("Mark all as read"). */
  menu?: MenuEntry[];
  folded: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  const sidebarMenu = useSidebarMenu();
  return (
    <ContextMenu
      items={menu.length ? [...menu, { type: "separator" }, ...sidebarMenu] : sidebarMenu}
      render={<fieldset aria-label={title} className="sidebar__list" />}
    >
      <div className="sidebar__listhead">
        <button
          type="button"
          className={folded ? "sidebar__toggle is-closed" : "sidebar__toggle"}
          aria-expanded={!folded}
          onClick={onToggle}
        >
          {title}
          <Icons.ChevronDown size={12} className="sidebar__chev" />
        </button>
        {action}
      </div>
      {!folded && children}
    </ContextMenu>
  );
}
