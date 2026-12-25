// A skill's text as its reader shows it: whole paragraphs, and links between its own files (`reference/x.md`), as the reader follows them.
const APP = "apx:skill-file/";

/** Where a relative link inside `from` points, as a path in the skill; undefined when it leaves it. */
function resolve(from: string, href: string): string | undefined {
  const parts = from.split("/").slice(0, -1);
  for (const s of href.replace(/[?#].*$/, "").split("/")) {
    if (!s || s === ".") continue;
    if (s !== "..") parts.push(s);
    else if (!parts.length) return undefined;
    else parts.pop();
  }
  return parts.join("/");
}

/** The text with each link to one of the skill's files turned into one the reader opens; any other stays as it is. */
export const linkFiles = (text: string, from: string, files: string[]): string => {
  const known = new Set(["SKILL.md", ...files]);
  const link = (all: string, href: string) => {
    if (/^[a-z][a-z0-9+.-]*:|^[/#]/i.test(href)) return all;
    const to = resolve(from, href);
    return to && known.has(to) ? `](${APP}${encodeURIComponent(to)})` : all;
  };
  // Code (the odd pieces) is shown as written.
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\]\(([^()\s]+)\)/g, link)))
    .join("");
};

/** The skill's file a reader link opens, if it is one. */
export const linkedFile = (href: string): string | undefined =>
  href.startsWith(APP) ? decodeURIComponent(href.slice(APP.length)) : undefined;

/** A line that starts something of its own: a heading, a list item, a quote, a table, code, a rule, a tag. */
const STARTS = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|<|[-*_=]{3,}\s*$)/;
/** A line the next one never belongs to. */
const CLOSED = /^\s*(?:#{1,6}\s|>|\||<|[-*_=]{3,}\s*$)|(?: {2}|\\)$/;

/** Files are written in short lines; the view breaks where the text does, so a paragraph's lines are put together. */
export function joinLines(text: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (fence || mark) {
      out.push(line);
      if (mark && (!fence || mark === fence)) fence = fence ? undefined : mark;
      open = false;
    } else if (open && line.trim() && !STARTS.test(line)) {
      out[out.length - 1] = `${out.at(-1)} ${line.trimStart()}`;
      open = !CLOSED.test(line);
    } else {
      out.push(line);
      // Four spaces after a blank line may be code.
      open = Boolean(line.trim()) && !CLOSED.test(line) && !(/^(?: {4}|\t)/.test(line) && !STARTS.test(line));
    }
  }
  return out.join("\n");
}
