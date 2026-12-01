import { Select } from "@apx/ui";
import { useT } from "../i18n/index.ts";

export function ConsultChoice({
  value,
  change,
  account,
  disabled,
  room,
}: {
  value?: boolean | undefined;
  change: (value: boolean | undefined) => void;
  account?: boolean;
  disabled?: boolean;
  room?: string;
}) {
  const t = useT();
  return (
    <Select
      label={room ? t("ch.consult.room", { room }) : t("ch.audienceConsult")}
      value={value === undefined ? "inherit" : value ? "allow" : "deny"}
      disabled={disabled ?? false}
      onValueChange={(v) => change(v === "inherit" ? undefined : v === "allow")}
      options={[
        {
          value: "inherit",
          label: t(account ? "ch.consult.default" : room ? "ch.consult.roomInherit" : "ch.consult.inherit"),
        },
        { value: "allow", label: t(room ? "ch.consult.roomAllow" : "ch.consult.allow") },
        { value: "deny", label: t(room ? "ch.consult.roomDeny" : "ch.consult.deny") },
      ]}
    />
  );
}
