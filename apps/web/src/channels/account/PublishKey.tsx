// The access token with which an Instagram account publishes its replies, added on its own: the other keys stay.
import type { ChannelInfo } from "@apx/protocol";
import { Button, Icons, Input, SettingRow } from "@apx/ui";
import { useState } from "react";
import { About } from "../../common/About.tsx";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";

/** An Instagram user access token, as Meta's page gives it. */
export const ACCESS_TOKEN = /^IG[\w-]{20,}$/;

export function PublishKey({ channel, onSave }: { channel: ChannelInfo; onSave(token: string): Promise<boolean> }) {
  const t = useT();
  const ready = channel.publishes === true;
  const [typing, setTyping] = useState(!ready);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const token = value.trim();
  const wrong = token.length > 0 && !ACCESS_TOKEN.test(token);
  const save = async () => {
    if (!ACCESS_TOKEN.test(token)) return;
    setBusy(true);
    const ok = await onSave(token);
    setBusy(false);
    if (!ok) return;
    setValue("");
    setTyping(false);
    notify(t("ig.publish.saved"), "info");
  };
  const title = t("ig.publish");
  return (
    <>
      <SettingRow
        title={title}
        description={t(ready ? "ig.publish.ready" : "ig.publish.missing")}
        help={<About what={title}>{t("ig.publish.help")}</About>}
      >
        {!typing && (
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Icons.Pencil size={14} />}
            onClick={() => setTyping(true)}
          >
            {t("tg.tokenChangeButton")}
          </Button>
        )}
      </SettingRow>
      {typing && (
        <div className="acct__fold">
          <div className="tgtoken">
            <Input
              aria-label={t("ig.access")}
              type="password"
              autoComplete="off"
              placeholder="IGAA…"
              value={value}
              onChange={(e) => setValue(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Enter" && void save()}
            />
            {ready && (
              <Button size="sm" variant="ghost" onClick={() => setTyping(false)}>
                {t("common.cancel")}
              </Button>
            )}
            <Button size="sm" disabled={!ACCESS_TOKEN.test(token)} loading={busy} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          </div>
          {wrong && (
            <p className="pform__hint" role="alert">
              {t("ig.publish.wrong")}
            </p>
          )}
        </div>
      )}
    </>
  );
}
