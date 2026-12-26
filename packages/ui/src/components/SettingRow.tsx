import type { ReactNode } from "react";
import { cx } from "../cx";

export interface SettingRowProps {
  /** Setting name. */
  title: ReactNode;
  /** One muted line saying how it stands now ("3 people"). An explanation that never changes goes in `help`. */
  description?: ReactNode;
  /** A `Help` after the title, for what the setting does and what each option is for. */
  help?: ReactNode;
  /** The control on the right: Switch, SegmentedControl, Button, a value. */
  children?: ReactNode;
  /** The control under the text, at full width (a paragraph to write); default: on the right. */
  stacked?: boolean;
  className?: string;
}

/** One settings line: title + description on the left, control on the right, hairline on top. */
export function SettingRow({ title, description, help, children, stacked, className }: SettingRowProps) {
  return (
    <div className={cx("apx-setting", stacked && "apx-setting--stacked", className)}>
      <div className="apx-setting__text">
        <div className="apx-setting__title">
          {title}
          {help}
        </div>
        {description && <div className="apx-setting__desc">{description}</div>}
      </div>
      {children != null && <div className="apx-setting__control">{children}</div>}
    </div>
  );
}
