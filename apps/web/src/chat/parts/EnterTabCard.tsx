import type { Part } from "@apx/protocol";
import { Button, Icons } from "@apx/ui";
import { useState } from "react";
import { hostPath } from "../../common/format.ts";
import { enterTab, respond } from "../../data/actions.ts";
import { useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";

type TabPart = Extract<Part, { type: "input" }> & { tab: NonNullable<Extract<Part, { type: "input" }>["tab"]> };

/** An agent needs the owner in a page: the way into that very tab, and to say it is done (DECISIONS.md#d-348). */
export function EnterTabCard({ part }: { part: TabPart }) {
  const t = useT();
  const [busy, setBusy] = useState<"enter" | "done" | "no">();
  const { tab } = part;
  const vm = tab.environment === "vm";
  const run = async (what: "enter" | "done" | "no", work: () => Promise<unknown>) => {
    setBusy(what);
    await work();
    setBusy(undefined);
  };
  const enter = async () => {
    if (vm) return go.panel("computer");
    const id = await enterTab(part.input_id);
    if (id && !tab.environment) go.browser(id);
  };
  return (
    <div className="inputcard is-pending" role="alert">
      <div className="inputcard__head">
        <Icons.Hand size={16} />
        <span className="inputcard__title">{t("input.tabTitle")}</span>
      </div>
      <p className="inputcard__prompt">{part.prompt}</p>
      <p className="resd__note">{tab.title || hostPath(tab.url)}</p>
      <div className="inputcard__actions">
        <Button size="sm" loading={busy === "enter"} disabled={Boolean(busy)} onClick={() => void run("enter", enter)}>
          {t(vm ? "input.tabComputer" : "input.tabEnter")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          loading={busy === "done"}
          disabled={Boolean(busy)}
          onClick={() => void run("done", () => respond(part.input_id, { text: t("input.tabDone") }))}
        >
          {t("input.tabDone")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={Boolean(busy)}
          onClick={() => void run("no", () => respond(part.input_id, { text: t("input.tabNo") }))}
        >
          {t("input.tabNo")}
        </Button>
      </div>
    </div>
  );
}
