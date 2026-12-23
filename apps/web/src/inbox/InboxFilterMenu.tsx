import type { Thread } from "@apx/protocol";
import { IconButton, Icons, Popover, Spinner } from "@apx/ui";
import { Suspense } from "react";
import { usePrefs } from "../data/prefs.ts";
import { useT } from "../i18n/index.ts";
import { FilterChips, InboxFilterBody } from "../lazy.ts";
import { filterCount, useInboxFilter } from "./inboxFilter.ts";

/**
 * The Inbox's filter: show or hide channel accounts, pick agents or projects (each with how many chats it has here);
 * the chosen ones show as chips under the tabs.
 */
export function InboxFilterMenu({ threads, agentsOnly = false }: { threads: Thread[]; agentsOnly?: boolean }) {
  const t = useT();
  const chosen = useInboxFilter((s) => s);
  // Hidden channel accounts count too: something is left out of the list.
  const hidden = usePrefs((s) => s.inboxHiddenChannels.length);
  const active = agentsOnly ? chosen.agents.length : filterCount(chosen) + hidden;
  return (
    <Popover
      align="end"
      width={300}
      label={t("inbox.filter")}
      className="inboxfilter"
      trigger={
        <IconButton
          size="sm"
          variant="secondary"
          shape="circle"
          className={active ? "inbox__headbtn inboxfilter__btn is-on" : "inbox__headbtn inboxfilter__btn"}
          label={active ? t("inbox.filter.on", { n: active }) : t("inbox.filter")}
          icon={
            <>
              <Icons.Filter />
              {active > 0 && (
                <span className="inboxfilter__count" aria-hidden="true">
                  {active}
                </span>
              )}
            </>
          }
        />
      }
    >
      <Suspense fallback={<Spinner size={14} />}>
        <InboxFilterBody threads={threads} agentsOnly={agentsOnly} />
      </Suspense>
    </Popover>
  );
}

/** What the Inbox is narrowed to, as chips under the tabs: loaded only once something narrows it. */
export function InboxFilterChips({ agentsOnly = false }: { agentsOnly?: boolean }) {
  const narrowed = useInboxFilter((s) => (agentsOnly ? s.agents.length : filterCount(s)) > 0);
  return narrowed ? (
    <Suspense fallback={null}>
      <FilterChips agentsOnly={agentsOnly} />
    </Suspense>
  ) : null;
}
