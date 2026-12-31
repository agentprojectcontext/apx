// A public comment as its author's chat keeps it: where it was made on the first line, in brackets, then its words.
// The agent reads it whole; the panel and the phone show the words, and where they were said beside them.

export type CommentBlock = {
  /** What it was made on, as the platform calls it: "Reel" or "Post". */
  kind: string;
  /** The platform's ids of the post, the comment and, when it answers another, that one. */
  post: string;
  id: string;
  parent?: string | undefined;
  /** The post's page, when it is known. */
  link?: string | undefined;
  body: string;
};

const HEADER = /^\[([A-Z][a-z]+) (\d+) · #(\d+)(?: ↳ #(\d+))?(?: · (https:\/\/[^\s\]]+))?\]\n/;

export const commentText = (c: CommentBlock): string =>
  `[${c.kind} ${c.post} · #${c.id}${c.parent ? ` ↳ #${c.parent}` : ""}${c.link ? ` · ${c.link}` : ""}]\n${c.body}`;

/** The comment in a message, or undefined when it is not one. */
export function receivedComment(text: string): CommentBlock | undefined {
  const m = HEADER.exec(text);
  if (!m) return undefined;
  const [head, kind = "", post = "", id = "", parent, link] = m;
  return { kind, post, id, ...(parent ? { parent } : {}), ...(link ? { link } : {}), body: text.slice(head.length) };
}
