type Shot = { media_id: string; title: string };

/**
 * The agent's last picture a Chrome card shows once the turn is over and nothing live came. The card names that
 * picture's page, which may not be the tab's page now.
 */
export function shownShot<S extends Shot>(o: { last: S | undefined; live: boolean; working: boolean }): S | undefined {
  return o.live || o.working ? undefined : o.last;
}
