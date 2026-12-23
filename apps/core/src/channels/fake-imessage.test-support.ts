// The Mac's Messages database, as much of it as the channel reads.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Messages' own tables, as much of them as the channel reads, and a way to add a message to them. */
export function messagesDb(file: string) {
  const d = new DatabaseSync(file);
  d.exec(`CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, attributedBody BLOB, is_from_me INTEGER,
      date INTEGER, handle_id INTEGER, item_type INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0,
      cache_has_attachments INTEGER DEFAULT 0);
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT, style INTEGER);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, filename TEXT, mime_type TEXT, transfer_name TEXT);
    CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);`);
  d.close();
  let n = 1;
  return function add(
    from: string,
    text: string,
    o: { me?: boolean; group?: boolean; reaction?: boolean; file?: { path: string; mime: string } } = {},
  ): void {
    const w = new DatabaseSync(file);
    try {
      w.prepare("INSERT OR IGNORE INTO handle (id) VALUES (?)").run(from);
      const h = w.prepare("SELECT ROWID AS id FROM handle WHERE id = ?").get(from) as { id: number };
      const chat = o.group ? "chat123456" : from;
      w.prepare(
        "INSERT INTO chat (chat_identifier, style) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM chat WHERE chat_identifier = ?)",
      ).run(chat, o.group ? 43 : 45, chat);
      const c = w.prepare("SELECT ROWID AS id FROM chat WHERE chat_identifier = ?").get(chat) as { id: number };
      const m = w
        .prepare(
          `INSERT INTO message (guid, text, is_from_me, date, handle_id, associated_message_type, cache_has_attachments)
           VALUES (?, ?, ?, 0, ?, ?, ?)`,
        )
        .run(`guid-${n++}`, text, o.me ? 1 : 0, h.id, o.reaction ? 2000 : 0, o.file ? 1 : 0);
      w.prepare("INSERT INTO chat_message_join VALUES (?, ?)").run(c.id, m.lastInsertRowid);
      if (o.file) {
        const a = w
          .prepare("INSERT INTO attachment (filename, mime_type, transfer_name) VALUES (?, ?, ?)")
          .run(o.file.path, o.file.mime, path.basename(o.file.path));
        w.prepare("INSERT INTO message_attachment_join VALUES (?, ?)").run(m.lastInsertRowid, a.lastInsertRowid);
      }
    } finally {
      w.close();
    }
  };
}
