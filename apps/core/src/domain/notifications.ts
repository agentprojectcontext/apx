// The attention tray's notices. A notice about something (an input, a task) replaces the unread one about the same
// thing, and is marked read once that thing no longer needs the owner.
import type { Notification, NotificationKind } from "@apx/protocol";
import type { Selectable } from "kysely";
import type { Bus } from "../bus.ts";
import type { NotificationsTable } from "../db/schema.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";

/** Read notices are dropped after this long. */
const KEEP_READ_MS = 30 * 24 * 3600_000;

const toNotification = (r: Selectable<NotificationsTable>): Notification => ({
  id: r.id,
  kind: r.kind as NotificationKind,
  level: r.level as Notification["level"],
  title: r.title,
  body: r.body,
  ...opt("thread_id", r.thread_id),
  ...opt("ref", r.ref),
  ...(r.rings ? { rings: r.rings as NonNullable<Notification["rings"]> } : {}),
  ...(r.insist ? { insist: true } : {}),
  created_at: r.created_at,
  ...opt("read_at", r.read_at),
});

export type NewNotification = {
  kind: NotificationKind;
  level?: Notification["level"];
  title: string;
  body?: string;
  thread_id?: string | undefined;
  ref?: string | undefined;
  /** While the one about the same thing is unread it changes in place, keeping its time: no device sounds again. */
  quiet?: boolean;
  /** It was asked for: where it is shown, whatever is open there. */
  rings?: Notification["rings"];
  /** An alarm: it sounds until it is stopped. */
  insist?: boolean | undefined;
};

/** Notices of a kind no longer told, left in the tray by earlier versions: no list or count has them (D-328). */
const RETIRED = "memory";

export function notificationsRepo({ one, all, run, tx }: Sql, bus: Bus) {
  const get = (id: string) => {
    const r = one(qb.selectFrom("notifications").selectAll().where("id", "=", id));
    return r ? toNotification(r) : undefined;
  };
  const emit = (id: string) => {
    const n = get(id);
    if (n) bus.emit({ type: "notification.updated", notification: n });
  };
  const unreadIds = (q = qb.selectFrom("notifications").select("id").where("read_at", "is", null)) =>
    all(q).map((r) => r.id);
  const markRead = (ids: string[]) => {
    if (!ids.length) return;
    run(qb.updateTable("notifications").set({ read_at: now() }).where("id", "in", ids));
    for (const id of ids) emit(id);
  };

  return {
    get,
    add(n: NewNotification): Notification {
      const at = now();
      const id = tx(() => {
        run(qb.deleteFrom("notifications").where("read_at", "<", new Date(Date.now() - KEEP_READ_MS).toISOString()));
        const same = n.ref
          ? one(
              qb
                .selectFrom("notifications")
                .select("id")
                .where("kind", "=", n.kind)
                .where("ref", "=", n.ref)
                .where("read_at", "is", null),
            )
          : undefined;
        const fields = {
          level: n.level ?? "info",
          title: n.title,
          body: n.body ?? "",
          thread_id: n.thread_id ?? null,
          rings: n.rings ?? null,
          insist: n.insist ? 1 : 0,
          created_at: at,
        };
        if (same) {
          const { created_at: _at, ...inPlace } = fields;
          run(
            qb
              .updateTable("notifications")
              .set(n.quiet ? inPlace : fields)
              .where("id", "=", same.id),
          );
          return same.id;
        }
        const fresh = newId("ntf");
        run(qb.insertInto("notifications").values({ id: fresh, kind: n.kind, ref: n.ref ?? null, ...fields }));
        return fresh;
      });
      emit(id);
      return get(id) as Notification;
    },
    list(o: { unreadOnly: boolean; limit: number }): Notification[] {
      let q = qb.selectFrom("notifications").selectAll().where("kind", "!=", RETIRED);
      if (o.unreadOnly) q = q.where("read_at", "is", null);
      return all(q.orderBy("created_at", "desc").limit(o.limit)).map(toNotification);
    },
    /** Whether an unread notice about `ref` of this kind is in the tray. */
    hasUnread(kind: Notification["kind"], ref: string): boolean {
      return Boolean(
        one(
          qb
            .selectFrom("notifications")
            .select("id")
            .where("kind", "=", kind)
            .where("ref", "=", ref)
            .where("read_at", "is", null),
        ),
      );
    },
    unread(): number {
      return Number(
        one(
          qb
            .selectFrom("notifications")
            .select((eb) => eb.fn.countAll().as("n"))
            .where("kind", "!=", RETIRED)
            .where("read_at", "is", null),
        )?.n ?? 0,
      );
    },
    /** Deleted chats take their notices along: unread ones are read first, so every tray drops them. */
    dropThreads(threadIds: string[]): void {
      if (!threadIds.length) return;
      markRead(
        unreadIds(
          qb.selectFrom("notifications").select("id").where("thread_id", "in", threadIds).where("read_at", "is", null),
        ),
      );
      run(qb.deleteFrom("notifications").where("thread_id", "in", threadIds));
    },
    /** Marks these (or every unread notice) read. */
    read(ids?: string[]): void {
      markRead(ids ?? unreadIds());
    },
    /** The thing a notice is about no longer needs the owner (answered, moved on). */
    resolve(kind: NotificationKind, ref: string): void {
      markRead(
        unreadIds(
          qb
            .selectFrom("notifications")
            .select("id")
            .where("kind", "=", kind)
            .where("ref", "=", ref)
            .where("read_at", "is", null),
        ),
      );
    },
    /**
     * The owner opened the conversation: its news is seen. A pending question stays until answered, and what
     * they asked to be told until they open or stop it: a chat left open on a screen nobody looks at must not take it.
     */
    readThread(threadId: string): void {
      markRead(
        unreadIds(
          qb
            .selectFrom("notifications")
            .select("id")
            .where("thread_id", "=", threadId)
            .where("kind", "!=", "input")
            .where("rings", "is", null)
            .where("read_at", "is", null),
        ),
      );
    },
  };
}
