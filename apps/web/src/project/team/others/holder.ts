/** Who a tool for other people is given to: an agent, wherever it answers, or an account, whichever agent answers there. */
export type Holder = { agent: string } | { channel: string };

/** What the owner made that it can use: an agent's, of its project; an account's, of any. */
export const ownOf = (who: Holder): { agent?: string } => ("agent" in who ? { agent: who.agent } : {});
