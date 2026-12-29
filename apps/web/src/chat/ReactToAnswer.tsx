import type { Message } from "@apx/protocol";
import { IconButton, Icons, Popover } from "@apx/ui";
import { Suspense, useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { ReactionChoices } from "../lazy.ts";

export function ReactToAnswer({ message }: { message: Message }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="center"
      label={t("msg.react")}
      className="reaction-choices"
      trigger={
        <IconButton
          size="sm"
          active={message.reactions?.some((r) => r.by === "owner") ?? false}
          disabled={busy}
          label={t("msg.react")}
          icon={<Icons.Smile />}
        />
      }
    >
      <Suspense fallback={null}>
        <ReactionChoices message={message} close={() => setOpen(false)} setBusy={setBusy} />
      </Suspense>
    </Popover>
  );
}
