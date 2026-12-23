import { createContext, Fragment, type ReactNode, useContext } from "react";

/** A word after an "@" (not inside an email or a longer word); an address like "@acme.app" is one word. */
export const MENTION = /(?<![\p{L}\p{N}_@])@[\p{L}\p{N}][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+)*/gu;

/** What "@name" shows as (a badge, a link to it), or nothing when the app has nothing with that name. */
export type MentionRenderer = (name: string) => ReactNode;

const MentionContext = createContext<MentionRenderer | undefined>(undefined);

/** Tells the text inside which "@names" the app knows. Without it, or for any other name, "@name" is plain text. */
export const MentionProvider = MentionContext.Provider;

export const useMentions = (): MentionRenderer | undefined => useContext(MentionContext);

/** A name the app knows, as a badge; with `onOpen` it leads to it. */
export function Mention({ name, onOpen }: { name: string; onOpen?: (() => void) | undefined }) {
  if (!onOpen) return <span className="apx-mention">@{name}</span>;
  return (
    <button type="button" className="apx-mention" onClick={onOpen}>
      @{name}
    </button>
  );
}

/** Plain text with each @mention the app knows drawn by `mention`; every other one stays as written. */
export function withMentions(text: string, mention?: MentionRenderer): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  if (mention)
    for (const m of text.matchAll(MENTION)) {
      const shown = mention(m[0].slice(1));
      if (!shown) continue;
      const at = m.index ?? 0;
      if (at > last) out.push(<Fragment key={`t${at}`}>{text.slice(last, at)}</Fragment>);
      out.push(<Fragment key={`m${at}`}>{shown}</Fragment>);
      last = at + m[0].length;
    }
  if (last < text.length) out.push(<Fragment key="end">{text.slice(last)}</Fragment>);
  return out;
}

/** Text with the @mentions the app knows. */
export function MentionText({ text }: { text: string }) {
  return <>{withMentions(text, useMentions())}</>;
}
