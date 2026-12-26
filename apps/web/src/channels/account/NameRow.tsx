import { Input, SettingRow } from "@apx/ui";
import { About } from "../../common/About.tsx";
import { useT } from "../../i18n/index.ts";
import { accountName, ownLabel } from "../accountName.ts";
import type { PaneProps } from "./types.ts";

/** The account's name everywhere in the app. With none of the owner's, the field shows the one it goes by. */
export function NameRow({ channel, draft, set }: Pick<PaneProps, "channel" | "draft" | "set">) {
  const t = useT();
  const label = draft.label ?? "";
  // The name an account starts with only repeats its app: nobody wrote it, so it is not theirs to correct.
  const value = label === channel.label ? ownLabel(channel, t) : label;
  return (
    <SettingRow title={t("ch.accountName")} help={<About what={t("ch.accountName")}>{t("ch.accountNameHint")}</About>}>
      <Input
        size="sm"
        aria-label={t("ch.accountName")}
        placeholder={accountName(channel, t)}
        value={value}
        maxLength={60}
        onChange={(e) => set({ label: e.currentTarget.value })}
      />
    </SettingRow>
  );
}
