import { Help, type HelpItem } from "@apx/ui";
import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";

/** The "?" after a setting's title: what it does, and what each option is for. `what` is the title it follows. */
export function About({ what, items, children }: { what: string; items?: HelpItem[]; children?: ReactNode }) {
  return (
    <Help label={useT()("common.about", { what })} {...(items ? { items } : {})}>
      {children}
    </Help>
  );
}
