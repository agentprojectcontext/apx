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

/**
 * A post's comments as Instagram hangs them: the ones made on the post, and under each, every answer to it or to another
 * of its answers. One whose comment is not here stands with the first.
 */
export function commentTree<M extends { id: string }>(
  comments: readonly M[],
  words: (m: M) => string,
): { first: M[]; under: Map<string, M[]> } {
  const read = comments.map((m) => ({ m, c: receivedComment(words(m)) }));
  const byId = new Map(read.flatMap((r) => (r.c ? [[r.c.id, r] as const] : [])));
  const first: M[] = [];
  const under = new Map<string, M[]>();
  for (const r of read) {
    let top = r;
    for (const seen = new Set([r]); ; seen.add(top)) {
      const next = top.c?.parent ? byId.get(top.c.parent) : undefined;
      if (!next || seen.has(next)) break;
      top = next;
    }
    if (top === r) first.push(r.m);
    else under.set(top.m.id, [...(under.get(top.m.id) ?? []), r.m]);
  }
  return { first, under };
}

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
