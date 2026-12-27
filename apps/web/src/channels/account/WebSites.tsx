import { CHANNEL_DEFAULTS } from "@apx/protocol/client";
import { siteOf } from "@apx/protocol/web-sites";
import { SettingRow, TagInput } from "@apx/ui";
import { useState } from "react";
import { About } from "../../common/About.tsx";
import { useT } from "../../i18n/index.ts";
import type { PaneProps } from "./types.ts";

const NONE = { only: [], never: [] };

/** Where the web search of an account may look for other people: only on some sites, or never on some. */
export function WebSites({ draft, set }: Pick<PaneProps, "draft" | "set">) {
  const t = useT();
  const [wrong, setWrong] = useState<{ list: "only" | "never"; typed: string }>();
  if ((draft.research ?? CHANNEL_DEFAULTS.research) === "off") return null;
  const sites = draft.web_sites ?? NONE;
  const change = (list: "only" | "never", typed: string[]) => {
    const kept = [...new Set(typed.flatMap((one) => siteOf(one) ?? []))];
    const bad = typed.find((one) => !siteOf(one));
    setWrong(bad ? { list, typed: bad } : undefined);
    const next = { ...sites, [list]: kept };
    set({ web_sites: next.only.length || next.never.length ? next : undefined });
  };
  return (["only", "never"] as const).map((list) => (
    <SettingRow
      key={list}
      title={t(`ch.sites.${list}`)}
      {...(wrong?.list === list ? { description: t("ch.sites.wrong", { typed: wrong.typed }) } : {})}
      {...(list === "only" ? { help: <About what={t("ch.sites.only")}>{t("ch.sites.help")}</About> } : {})}
    >
      <TagInput
        label={t(`ch.sites.${list}`)}
        className="emailallowed"
        max={20}
        maxLength={200}
        placeholder={t(`ch.sites.${list}.none`)}
        removeLabel={t("ch.sites.remove")}
        value={sites[list]}
        onValueChange={(typed) => change(list, typed)}
      />
    </SettingRow>
  ));
}
