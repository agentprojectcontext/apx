type Shot = { media_id: string; title: string };

/**
 * The agent's picture a Chrome card shows instead of the live one: the one the owner picked, or once the turn is over
 * and nothing live came, the last. The card names that picture's page, which may not be the tab's page now.
 */
export function shownShot<S extends Shot>(o: {
  picked: S | undefined;
  last: S | undefined;
  live: boolean;
  working: boolean;
}): S | undefined {
  return o.picked ?? (o.live || o.working ? undefined : o.last);
}
