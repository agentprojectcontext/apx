import { type ReactNode, useState } from "react";

const DRAG_TYPE = "application/x-apx-sidebar-row";

/**
 * One of the sidebar menu's rows the owner can move: press and drag it over another, it goes before or
 * after that one. Rows that order their own items (a section's projects) keep doing so; only this element's own drag
 * moves it.
 */
export function SidebarReorder({
  id,
  order,
  onMove,
  disabled = false,
  children,
}: {
  id: string;
  order: readonly string[];
  onMove(id: string, index: number): void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const [drop, setDrop] = useState<"before" | "after">();
  const after = (e: React.DragEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientY > box.y + box.height / 2;
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drag and drop of a row whose own controls stay the buttons inside it.
    <div
      className={`sidebar-reorder${dragging ? " is-dragging" : ""}${drop ? ` is-drop-${drop}` : ""}`}
      draggable={!disabled}
      onDragStart={(e) => {
        // A row inside that has its own order (a project, a channel) drags itself, not the section.
        if ((e.target as HTMLElement).closest("[draggable='true']") !== e.currentTarget) return;
        e.dataTransfer.setData(DRAG_TYPE, id);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDrop(after(e) ? "after" : "before");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
      }}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(DRAG_TYPE);
        setDrop(undefined);
        if (!from || from === id) return;
        e.preventDefault();
        const rest = order.filter((x) => x !== from);
        const at = rest.indexOf(id);
        if (at >= 0) onMove(from, at + Number(after(e)));
      }}
      onDragEnd={() => {
        setDragging(false);
        setDrop(undefined);
      }}
    >
      {children}
    </div>
  );
}
