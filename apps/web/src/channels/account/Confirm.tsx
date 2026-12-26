import { Button, Dialog } from "@apx/ui";
import type { ReactNode } from "react";
import { useT } from "../../i18n/index.ts";

/** Asks before something that cannot be taken back, or before unsaved edits are lost. */
export function Confirm({
  title,
  body,
  yes,
  danger,
  onYes,
  onClose,
}: {
  title: string;
  body: ReactNode;
  yes: string;
  danger?: boolean;
  onYes(): void;
  onClose(): void;
}) {
  const t = useT();
  return (
    <Dialog
      open
      size="sm"
      title={title}
      description={body}
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && onClose()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onYes}>
            {yes}
          </Button>
        </>
      }
    />
  );
}
