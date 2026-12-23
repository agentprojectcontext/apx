import { ContextMenu, Icons, type MenuEntry, NavItem } from "@apx/ui";
import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { useSidebarMenu } from "./sidebarParts.ts";

/** A list in sight under the sidebar's menu (recent chats, projects): its title folds it, and "Show more" opens it whole. */
export function SidebarList({
  title,
  action,
  menu = [],
  folded,
  onToggle,
  more,
  children,
}: {
  title: string;
  action?: ReactNode;
  /** The list's own actions ("Mark all as read"). */
  menu?: MenuEntry[];
  folded: boolean;
  onToggle(): void;
  /** Rows left out: whether they show now, and the row that shows or hides them. */
  more?: { open: boolean; onToggle(): void } | undefined;
  children: ReactNode;
}) {
  const t = useT();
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
      {!folded && more && (
        <NavItem
          className="sidebar__more"
          icon={<Icons.Ellipsis />}
          label={t(more.open ? "nav.showLess" : "nav.showMore")}
          onClick={more.onToggle}
        />
      )}
    </ContextMenu>
  );
}
