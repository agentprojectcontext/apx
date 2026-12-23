import { ContextMenu, type MenuEntry } from "@apx/ui";
import type { ReactNode } from "react";
import { SidebarFlyout } from "./SidebarFlyout.tsx";
import { useSidebarMenu } from "./sidebarParts.ts";

/**
 * One section of the sidebar as a row (`icon`, `count`) whose items open beside it. A right click on it (not on one of
 * its items) offers `menu`, then the sidebar's own menu.
 */
export function SidebarSection({
  menu = [],
  children,
  ...row
}: {
  rail: boolean;
  title: string;
  icon: ReactNode;
  action?: ReactNode;
  /** What can be done here, under its items. */
  foot?: ReactNode;
  unread?: number;
  count?: number;
  running?: boolean;
  active?: boolean;
  /** Said on the row in place of its count. */
  note?: string;
  /** What it says while it has nothing in it. */
  empty?: string;
  /** The section's own actions ("Mark all as read"). */
  menu?: MenuEntry[];
  children?: ReactNode;
}) {
  const sidebarMenu = useSidebarMenu();
  return (
    // Its items keep their own menus; its title, its empty space and the row itself open this one.
    <ContextMenu items={menu.length ? [...menu, { type: "separator" }, ...sidebarMenu] : sidebarMenu} render={<div />}>
      <SidebarFlyout {...row}>{children}</SidebarFlyout>
    </ContextMenu>
  );
}
