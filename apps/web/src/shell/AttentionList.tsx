import type { Notification } from "@apx/protocol";
import { noticeEvent } from "@apx/protocol/notice-target";
import { AgentAvatar, Button, EngineIcon, Icons } from "@apx/ui";
import { useMemo } from "react";
import { shortWhen } from "../common/format.ts";
import { useEngineLabel } from "../common/useEngineLabel.ts";
import { client } from "../data/client.ts";
import { blobOf, projectName, threadAgent } from "../data/identity.ts";
import { notify } from "../data/notices.ts";
import { readNotifications, useAttention } from "../data/notifications.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { noticeBooking } from "./noticeTarget.ts";
import { openNotice } from "./openNotice.ts";

const KIND_ICON: Record<Notification["kind"], typeof Icons.Bell> = {
  input: Icons.Hand,
  task: Icons.ListChecks,
  due: Icons.Calendar,
  routine: Icons.RefreshCw,
  channel: Icons.Send,
  agent: Icons.Bell,
  run: Icons.Activity,
};

/** The bell's list, loaded when it first opens: the newest notices, unread first. */
export function AttentionList({ onOpened }: { onOpened: () => void }) {
  const t = useT();
  const items = useAttention((s) => s.items);
  const unread = useAttention((s) => s.unread);
  const list = useMemo(
    () =>
      Object.values(items)
        .sort((a, b) => Number(!b.read_at) - Number(!a.read_at) || b.created_at.localeCompare(a.created_at))
        .slice(0, 30),
    [items],
  );
  return (
    <>
      <div className="attention__head">
        <span className="attention__title">{t("topbar.notifications")}</span>
        {unread > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void readNotifications()}>
            {t("attention.readAll")}
          </Button>
        )}
      </div>
      {list.length ? (
        <div className="running__list">
          {list.map((n) => (
            <NoticeRow
              key={n.id}
              notice={n}
              onOpen={() => {
                onOpened();
                openNotice(n);
              }}
            />
          ))}
        </div>
      ) : (
        <p className="running__empty">{t("attention.empty")}</p>
      )}
    </>
  );
}

/** Stops reminders of a calendar event and the rest of its series; its notice leaves the tray. */
async function muteEvent(series: string, title: string, failed: (error: string) => string): Promise<void> {
  try {
    await client.call("integrations.mute_event", { series, title, muted: true });
  } catch (e) {
    notify(failed(e instanceof Error ? e.message : String(e)));
  }
}

/** Cancels an appointment a contact booked: it leaves the calendar and they are told. */
async function cancelBooking(id: string, failed: (error: string) => string): Promise<void> {
  try {
    await client.call("contacts.cancel_booking", { id, tell: true });
  } catch (e) {
    notify(failed(e instanceof Error ? e.message : String(e)));
  }
}

/**
 * A notice: who it comes from, what happened and when, the text in two lines, then who · project. A calendar
 * reminder can be told not to come again; an appointment a contact booked can be canceled.
 */
function NoticeRow({ notice: n, onOpen }: { notice: Notification; onOpen: () => void }) {
  const t = useT();
  const series = noticeEvent(n);
  const booking = noticeBooking(n);
  if (!series && !booking) return <NoticeButton notice={n} onOpen={onOpen} />;
  const failed = (error: string) => t("error.change", { error });
  return (
    <div className="attention__item">
      <NoticeButton notice={n} onOpen={onOpen} />
      <div className="attention__actions">
        {series && (
          <Button size="sm" variant="ghost" onClick={() => void muteEvent(series, n.title, failed)}>
            {t("attention.muteEvent")}
          </Button>
        )}
        {booking && (
          <Button size="sm" variant="ghost" onClick={() => void cancelBooking(booking, failed)}>
            {t("attention.cancelBooking")}
          </Button>
        )}
      </div>
    </div>
  );
}

function NoticeButton({ notice: n, onOpen }: { notice: Notification; onOpen: () => void }) {
  const t = useT();
  const thread = useData((s) => (n.thread_id ? s.threads[n.thread_id] : undefined));
  const agent = useData((s) => threadAgent(thread, s.agents));
  const projects = useData((s) => s.projects);
  const engine = useEngineLabel(thread?.engine);
  const Icon = KIND_ICON[n.kind];
  const kind = t(n.ref?.startsWith("alarm:") ? "attention.kind.alarm" : `attention.kind.${n.kind}`);
  // An engine session speaks as its engine, not as the agent that started it.
  const who = engine ?? agent?.name;
  // A notice titled after its agent says what happened instead; the agent's name goes to the foot.
  const titled = n.title !== who;
  const meta = [titled ? kind : undefined, who, thread ? projectName(projects, thread.project_id) : undefined].filter(
    Boolean,
  );
  return (
    <button type="button" className={n.read_at ? "attention__row" : "attention__row is-unread"} onClick={onOpen}>
      {thread?.engine ? (
        <EngineIcon engine={thread.engine} tile size={28} />
      ) : agent ? (
        <AgentAvatar name={agent.name} blob={blobOf(agent)} size={28} animated={false} />
      ) : (
        <span className={`attention__icon is-${n.level}`}>
          <Icon size={14} />
        </span>
      )}
      <span className="attention__main">
        <span className="attention__top">
          <span className="attention__subject">{titled ? n.title : kind}</span>
          <span className="attention__time">{shortWhen(n.created_at)}</span>
        </span>
        {n.body && <span className="attention__body">{n.body}</span>}
        {meta.length > 0 && <span className="attention__meta">{meta.join(" · ")}</span>}
      </span>
    </button>
  );
}
