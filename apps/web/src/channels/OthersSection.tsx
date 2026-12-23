import type { Unattended } from "@apx/protocol";
import { Button, SettingRow, Switch } from "@apx/ui";
import { useState } from "react";
import { loadChannels, useChannels } from "../data/channels.ts";
import { client } from "../data/client.ts";
import { notify } from "../data/notices.ts";
import { type T, usePack, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { accountName } from "./accountName.ts";
import { isChannelKind } from "./kinds.ts";

/** Who of an account it is about: everyone who writes, or how many contacts and which rooms. */
const whoOf = (u: Unattended, t: T): string =>
  [
    u.everyone
      ? t("chs.others.everyone")
      : u.people
        ? t(u.people === 1 ? "chs.others.people.one" : "chs.others.people.other", { n: u.people })
        : "",
    u.rooms.length && !u.everyone ? u.rooms.map((r) => `#${r}`).join(", ") : "",
  ]
    .filter(Boolean)
    .join(" · ");

/** Whether the super-agent answers other people, and the accounts where that decides if someone answers them. */
export function OthersSection() {
  const t = useT();
  const others = useChannels((s) => s.others);
  const channels = useChannels((s) => s.channels);
  const [busy, setBusy] = useState(false);
  const strings = usePack("account");
  if (!others || !strings) return null;
  const on = others.super_agent;
  const change = async (super_agent: boolean) => {
    setBusy(true);
    try {
      await client.call("channels.others.set", { super_agent });
    } catch (e) {
      notify(t("error.channels", { error: e instanceof Error ? e.message : String(e) }));
    }
    await loadChannels();
    setBusy(false);
  };
  return (
    <section className="chs__others" aria-label={t("chs.others.title")}>
      <SettingRow title={t("chs.others.title")} description={t(on ? "chs.others.on" : "chs.others.off")}>
        <Switch
          size="sm"
          aria-label={t("chs.others.title")}
          checked={on}
          disabled={busy}
          onCheckedChange={(v) => void change(v)}
        />
      </SettingRow>
      {others.unattended.length > 0 && (
        <>
          <p className="chs__othershead">{t(on ? "chs.others.answersIn" : "chs.others.nobodyIn")}</p>
          <ul className="chs__otherslist">
            {others.unattended.map((u) => {
              const account = channels.find((c) => c.id === u.channel);
              const kind = account?.type;
              const name = account ? accountName(account, t) : u.label;
              return (
                <li key={u.channel}>
                  <span className="chs__otherswho">
                    <strong>{name}</strong>
                    <span>{whoOf(u, t)}</span>
                  </span>
                  {kind && isChannelKind(kind) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t("chs.others.chooseFor", { name })}
                      onClick={() => go.channelSettings(kind, u.channel, u.everyone ? "behavior" : "contacts")}
                    >
                      {t("chs.others.choose")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
