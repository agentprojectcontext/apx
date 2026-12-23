/**
 * The key a notice reads from: its code, and the wording its `variant` picks (`notice.<code>.<variant>`). Apart from the
 * texts, so a first screen can name a notice without loading every one of them.
 */
export const noticeKey = (part: { code: string; vars?: Record<string, string | number> | undefined }) =>
  `notice.${part.code}${part.vars?.variant ? `.${part.vars.variant}` : ""}`;
