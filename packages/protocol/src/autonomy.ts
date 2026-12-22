/** The permission modes in the order the owner picks from, and the one an agent and a project that set none work in. */
export const AUTONOMY_MODES = ["manual", "auto", "accept_edits", "plan", "total"] as const;
type Mode = (typeof AUTONOMY_MODES)[number];
export const DEFAULT_AUTONOMY: Mode = "auto";

/** How much a mode holds back, least first: Plan changes nothing, Manual asks for every change. */
const MODE_STRICTNESS: Record<Mode, number> = { total: 0, auto: 1, accept_edits: 2, manual: 3, plan: 4 };
/** The mode that holds back most of those given. */
export const strictestMode = (first: Mode, ...rest: Mode[]): Mode =>
  rest.reduce((m, a) => (MODE_STRICTNESS[a] > MODE_STRICTNESS[m] ? a : m), first);
