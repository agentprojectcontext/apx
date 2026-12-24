import { type ReactNode, useState } from "react";

/**
 * One of the sidebar menu's rows the owner can move: press and drag it over another, it goes before or
 * after that one. Rows that order their own items (a section's projects) keep doing so; only this element's own drag
 * moves it. `kind` keeps two lists apart: a row only drops among its own. `folded`: out of sight and of reach.
 * `into`: what drops on it goes right after it, wherever on it (a folded "More").
 */
export function SidebarReorder({
  id,
  order,
  onMove,
  disabled = false,
  kind = "row",
  folded = false,
  into = false,
  className = "",
  children,
}: {
  id: string;
  order: readonly string[];
  onMove(id: string, index: number): void;
  disabled?: boolean;
  kind?: string;
  folded?: boolean;
  into?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const type = `application/x-apx-sidebar-${kind}`;
  const [dragging, setDragging] = useState(false);
  const [drop, setDrop] = useState<"before" | "after">();
  const after = (e: React.DragEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return into || e.clientY > box.y + box.height / 2;
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drag and drop of a row whose own controls stay the buttons inside it.
    <div
      className={`sidebar-reorder ${className}${folded ? " is-folded" : ""}${into ? " is-into" : ""}${dragging ? " is-dragging" : ""}${drop ? ` is-drop-${drop}` : ""}`}
      inert={folded}
      draggable={!disabled}
      onDragStart={(e) => {
        // A row inside that has its own order (a project, a channel) drags itself, not the section.
        if ((e.target as HTMLElement).closest("[draggable='true']") !== e.currentTarget) return;
        e.dataTransfer.setData(type, id);
        e.dataTransfer.effectAllowed = "move";
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(type)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDrop(after(e) ? "after" : "before");
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
      }}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(type);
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
