import { Button, Dialog } from "@apx/ui";
import { useState } from "react";
import { useT } from "../../i18n/index.ts";
import { phoneOf } from "../PhoneForm.tsx";
import { claimAddress } from "../personWrites.ts";
import type { ContactLine } from "./contactLines.ts";
import { keepSeen, unclaimAddress } from "./seen.ts";

/** Before an address becomes the owner's, or stops being theirs: what changes, said in the owner's words. */
export function AskMine({
  kind,
  line,
  channelId,
  done,
}: {
  kind: "mine" | "notMine";
  line: ContactLine;
  channelId: string;
  done(): void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const shownAddress = line.address ? phoneOf(line.address) : line.name;
  const address = line.person?.addresses.find((a) => a.channel === channelId && a.external_id === line.address);
  const confirm = async () => {
    setBusy(true);
    const ok =
      kind === "notMine"
        ? Boolean(address) && (await unclaimAddress(address?.id ?? ""))
        : address
          ? await claimAddress(address.id)
          : Boolean(line.address) && (await keepSeen(channelId, line.address ?? "", "owner"));
    setBusy(false);
    if (ok) done();
  };
  const body =
    kind === "notMine"
      ? t("acct.notMine.body", { address: shownAddress })
      : line.person
        ? t("acct.mine.bodyContact", { address: shownAddress, name: line.name })
        : t("acct.mine.body", { address: shownAddress });
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && done()}
      title={t(kind === "notMine" ? "acct.notMine.title" : "acct.mine.title")}
      description={body}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={done}>
            {t("common.cancel")}
          </Button>
          <Button variant={kind === "notMine" ? "danger" : "primary"} loading={busy} onClick={() => void confirm()}>
            {t(kind === "notMine" ? "acct.notMine.do" : "ch.claim.do")}
          </Button>
        </>
      }
    />
  );
}
