import type { ChannelRooms } from "@apx/protocol";
import { Field, SettingRow, Textarea } from "@apx/ui";
import { useState } from "react";
import { About } from "../../common/About.tsx";
import { useT } from "../../i18n/index.ts";
import { CommentsRow } from "./CommentsRow.tsx";
import { Limit } from "./parts.tsx";
import type { PaneProps } from "./types.ts";

/** Instagram's comments among all the settings: how they are answered, how many an hour, and what stays unanswered. */
export function CommentsPane(props: Pick<PaneProps, "channel" | "draft" | "set"> & { onToken(): void }) {
  const t = useT();
  const { channel, draft, set } = props;
  const cur = draft.rooms ?? channel.rooms;
  // Notes and rules written here before the account had its own still count: shown only to whoever has some.
  const [had] = useState({ knowledge: Boolean(cur?.knowledge.trim()), rules: Boolean(cur?.rules.trim()) });
  const change = (patch: Partial<ChannelRooms>) => cur && set({ rooms: { ...cur, ...patch } });
  const words = (key: "knowledge" | "rules", max: number, rows: number) =>
    had[key] && (
      <Field label={t(`comments.${key}`)}>
        {(id) => (
          <Textarea
            id={id}
            rows={rows}
            maxLength={max}
            value={cur?.[key] ?? ""}
            onChange={(e) => change({ [key]: e.currentTarget.value })}
          />
        )}
      </Field>
    );
  return (
    <>
      <CommentsRow {...props} />
      {cur && (
        <SettingRow title={t("rooms.limits")} help={<About what={t("rooms.limits")}>{t("comments.limitsHint")}</About>}>
          <span className="rooms__limits">
            <Limit
              label={t("comments.perHour")}
              value={cur.limits.room_replies_per_hour}
              min={1}
              max={600}
              onSave={(v) => change({ limits: { ...cur.limits, room_replies_per_hour: v } })}
            />
          </span>
        </SettingRow>
      )}
      {words("knowledge", 12_000, 6)}
      {words("rules", 2000, 3)}
      <SettingRow title={t("comments.live")} description={t("comments.live.hint")} />
      <SettingRow title={t("comments.private")} description={t("comments.private.hint")} />
    </>
  );
}
