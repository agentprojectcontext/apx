// Instagram's public comments, in both views of its settings: one choice, with what each means, and what it still needs
// to publish (DECISIONS.md#d-362).
import { type CommentMode, commentsOf, withComments } from "@apx/protocol/comment-mode";
import { Button, Select, SettingRow } from "@apx/ui";
import { useT } from "../../i18n/index.ts";
import { NO_ROOMS } from "./RoomList.tsx";
import type { PaneProps } from "./types.ts";

const MODES: readonly CommentMode[] = ["ask", "alone", "keep"];

export function CommentsRow({
  channel,
  draft,
  set,
  onToken,
}: Pick<PaneProps, "channel" | "draft" | "set"> & {
  /** Goes to where the access token is added. */
  onToken(): void;
}) {
  const t = useT();
  const cur = draft.rooms ?? channel.rooms ?? { ...NO_ROOMS, limits: { ...NO_ROOMS.limits, user_cooldown_s: 0 } };
  const mode = commentsOf(cur) ?? "keep";
  return (
    <>
      <SettingRow title={t("comments.title")} description={t(`comments.${mode}.hint`)}>
        <Select
          size="sm"
          label={t("comments.title")}
          value={mode}
          onValueChange={(v) => v && set({ rooms: withComments(cur, v as CommentMode) })}
          options={MODES.map((value) => ({ value, label: t(`comments.${value}`) }))}
        />
      </SettingRow>
      {mode !== "keep" && channel.publishes === false && (
        <div className="acct__note">
          <span>{t("comments.noToken")}</span>
          <Button size="sm" variant="link" onClick={onToken}>
            {t("comments.addToken")}
          </Button>
        </div>
      )}
    </>
  );
}
