// What may be used with the people of an account, whichever agent answers there: at hand in its settings, so changing the
// agent changes nothing of it. What the agent brings of its own is told, with the way to it.
import "../../styles/others.css";
import type { AttentionTool, ChannelInfo, Result } from "@apx/protocol";
import { Button, Icons, SettingRow } from "@apx/ui";
import { useCallback, useEffect, useState } from "react";
import { About } from "../../common/About.tsx";
import { client } from "../../data/client.ts";
import { useShownAgents } from "../../data/state.ts";
import { usePack, useT } from "../../i18n/index.ts";
import { ToolDialog } from "../../project/team/others/ToolDialog.tsx";
import { ToolRow } from "../../project/team/others/ToolRow.tsx";
import { go } from "../../shell/nav.ts";
import type { PaneProps } from "./types.ts";

type Props = Pick<PaneProps, "leave"> & { channel: ChannelInfo; answerer: string };

export function ToolsRow(props: Props) {
  return usePack("team") ? <Tools {...props} /> : null;
}

function Tools({ channel, answerer, leave }: Props) {
  const t = useT();
  const agent = useShownAgents()[answerer];
  const [now, setNow] = useState<Result<"attention.tools">>();
  const [brings, setBrings] = useState(0);
  const [open, setOpen] = useState<AttentionTool | "new">();
  const load = useCallback(
    () =>
      client
        .call("attention.tools", { channel: channel.id })
        .then(setNow)
        .catch(() => {}),
    [channel.id],
  );
  useEffect(() => void load(), [load]);
  useEffect(() => {
    let live = true;
    client
      .call("attention.tools", { agent: answerer })
      .then((r) => live && setBrings(r.tools.length))
      .catch(() => live && setBrings(0));
    return () => {
      live = false;
    };
  }, [answerer]);
  return (
    <>
      <SettingRow
        title={t("simple.tools")}
        help={<About what={t("simple.tools")}>{t("simple.tools.help")}</About>}
        {...(now && !now.tools.length ? { description: t("simple.tools.none") } : {})}
      >
        <Button size="sm" variant="secondary" leadingIcon={<Icons.Plus size={14} />} onClick={() => setOpen("new")}>
          {t("simple.tools.add")}
        </Button>
      </SettingRow>
      {now && now.tools.length > 0 && (
        <div className="acct__tools">
          {now.tools.map((g) => (
            <ToolRow key={g.id} mode tool={g} onClick={() => setOpen(g)} />
          ))}
        </div>
      )}
      {brings > 0 && agent && (
        <div className="acct__note">
          <span>
            {t(brings === 1 ? "simple.tools.brings.one" : "simple.tools.brings.other", {
              agent: agent.name,
              n: brings,
            })}
          </span>
          <Button
            size="sm"
            variant="link"
            onClick={() =>
              leave(() => {
                go.closeChannelDialogs();
                go.agent(answerer, "others");
              })
            }
          >
            {t("simple.see")}
          </Button>
        </div>
      )}
      {open && (
        <ToolDialog
          who={{ channel: channel.id }}
          project={undefined}
          had={open === "new" ? undefined : open}
          onSaved={() => void load()}
          onClose={() => setOpen(undefined)}
        />
      )}
    </>
  );
}
