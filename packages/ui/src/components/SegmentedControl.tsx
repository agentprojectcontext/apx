import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { cloneElement, type DragEvent, type HTMLAttributes, type ReactNode, useState } from "react";
import { centered } from "../centered";
import { cx } from "../cx";
import { ContextMenu } from "./ContextMenu";
import type { MenuEntry } from "./menuEntries";

export interface SegmentedOption {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
}

export interface SegmentedControlProps {
  options: SegmentedOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  size?: "sm" | "md";
  /** Accessible name for the group. */
  label?: string;
  /** Shows the choice without letting it change (a setting another one fixes). */
  disabled?: boolean;
  className?: string;
  /** What a right click on one option offers (none: the right click goes to what holds the control). */
  menu?: (value: string) => MenuEntry[] | undefined;
  /** The options can be dragged into another order: called with every value in the new one. */
  onReorder?: (values: string[]) => void;
}

const DRAG_TYPE = "application/x-apx-segment";

/** 2–4 mutually exclusive options in one pill: Light/Dark, Auto/Ask/Plan, list/board. */
export function SegmentedControl({
  options,
  value,
  defaultValue,
  onValueChange,
  size = "md",
  label,
  disabled,
  className,
  menu,
  onReorder,
}: SegmentedControlProps) {
  const [inner, setInner] = useState(defaultValue ?? options[0]?.value);
  const [dragged, setDragged] = useState<string>();
  const [drop, setDrop] = useState<{ value: string; after: boolean }>();
  const over = (e: DragEvent<HTMLElement>, value: string) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { value, after: e.clientX > box.x + box.width / 2 };
  };
  const settle = () => {
    setDragged(undefined);
    setDrop(undefined);
  };
  // Only an option of this same control drops here.
  const moving = (value: string): HTMLAttributes<HTMLElement> =>
    onReorder && !disabled
      ? {
          draggable: true,
          onDragStart: (e) => {
            e.dataTransfer.setData(DRAG_TYPE, value);
            e.dataTransfer.effectAllowed = "move";
            setDragged(value);
          },
          onDragOver: (e) => {
            if (dragged === undefined || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            const at = over(e, value);
            if (at.value !== drop?.value || at.after !== drop.after) setDrop(at);
          },
          onDrop: (e) => {
            if (dragged === undefined) return;
            e.preventDefault();
            const values = options.map((o) => o.value);
            const rest = values.filter((v) => v !== dragged);
            const { after } = over(e, value);
            if (dragged !== value) rest.splice(rest.indexOf(value) + Number(after), 0, dragged);
            settle();
            if (dragged !== value && rest.some((v, i) => v !== values[i])) onReorder(rest);
          },
          onDragEnd: settle,
        }
      : {};
  const current = value ?? inner;
  return (
    <RadioGroup
      value={current}
      onValueChange={(v: string) => {
        setInner(v);
        onValueChange?.(v);
      }}
      aria-label={label}
      disabled={disabled}
      className={cx("apx-segmented", `apx-segmented--${size}`, className)}
    >
      {options.map((o) => {
        const item = (
          <Radio.Root
            key={o.value}
            value={o.value}
            nativeButton
            render={<button type="button" />}
            className={cx(
              "apx-segmented__item",
              current === o.value && "is-selected",
              dragged === o.value && "is-dragging",
              drop?.value === o.value && dragged !== o.value && (drop.after ? "is-drop-after" : "is-drop-before"),
            )}
            {...moving(o.value)}
          />
        );
        const items = menu?.(o.value);
        // The option itself takes the right click, so the menu opens anywhere on it.
        return items?.length ? (
          <ContextMenu key={o.value} items={items} render={item}>
            {o.icon}
            {centered(o.label)}
          </ContextMenu>
        ) : (
          cloneElement(item, undefined, o.icon, centered(o.label))
        );
      })}
    </RadioGroup>
  );
}
