import "../styles/corner.css";
import "../styles/alarm.css";
import type { Notification } from "@apx/protocol";
import { Button, Icons, ProjectTile } from "@apx/ui";
import { createPortal } from "react-dom";
import { client } from "../data/client.ts";
import { readNotifications } from "../data/notifications.ts";
import { useT } from "../i18n/index.ts";
import { useAlarms } from "./alarmRing.ts";

const AGAIN_MS = 10 * 60_000;

/** The alarms ringing here, over whatever is on screen until each is answered. */
export function AlarmCards() {
  const alarms = useAlarms();
  if (!alarms.length) return null;
  return createPortal(
    <div className="alarms">
      {alarms.map((n) => (
        <AlarmCard key={n.id} alarm={n} />
      ))}
    </div>,
    document.body,
  );
}

function AlarmCard({ alarm: n }: { alarm: Notification }) {
  const t = useT();
  const done = () => readNotifications([n.id]);
  const again = async () => {
    await client.call("alarms.set", {
      text: n.title,
      at: new Date(Date.now() + AGAIN_MS).toISOString(),
      on: n.rings ?? "all",
    });
    await done();
  };
  return (
    <div className="corner__card alarms__card" role="alert">
      <div className="corner__head">
        <ProjectTile tone="warning" size={24} icon={<Icons.Bell size={14} />} />
        <div className="corner__title">{n.title}</div>
      </div>
      <div className="corner__actions">
        <Button size="sm" variant="secondary" fullWidth onClick={() => void again()}>
          {t("alarm.again")}
        </Button>
        <Button size="sm" fullWidth onClick={() => void done()}>
          {t("common.done")}
        </Button>
      </div>
    </div>
  );
}
