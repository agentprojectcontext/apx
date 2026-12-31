import { Icons } from "@apx/ui";
import { useEffect, useState } from "react";
import { usePageVisible } from "../common/useInView.ts";
import { client } from "../data/client.ts";
import { useT } from "../i18n/index.ts";
import "./OpenElsewhere.css";

/** How often a session open in its own program is read again while it is on screen. */
const AGAIN_MS = 10_000;

/** An engine session's chat kept up with its own program: what was said there comes in, and whether it is open there. */
export function OpenElsewhere({ thread }: { thread: string }) {
  const t = useT();
  const visible = usePageVisible();
  const [app, setApp] = useState<string>();
  useEffect(() => {
    if (!visible) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const look = async () => {
      // One that cannot be read now shows as it was.
      const r = await client.call("sessions.refresh", { thread }).catch(() => undefined);
      if (!live) return;
      setApp(r?.open);
      // Closed, nobody writes in it but this chat.
      if (r?.open) timer = setTimeout(look, AGAIN_MS);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [thread, visible]);
  if (!app) return null;
  return (
    <div className="openelsewhere" role="status">
      <Icons.Monitor size={13} />
      <span>{t("engine.openIn", { app })}</span>
    </div>
  );
}
