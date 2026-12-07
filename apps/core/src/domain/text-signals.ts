/** The answer that means "nothing to tell the owner this time". */
export const SKIP_ANSWER = "SKIP";

/** "SKIP", "**SKIP**", "`skip`." all mean the agent had nothing to say. */
export const isSkip = (text: string): boolean => text.replace(/[.\s*_`~"'!]/g, "").toUpperCase() === SKIP_ANSWER;
