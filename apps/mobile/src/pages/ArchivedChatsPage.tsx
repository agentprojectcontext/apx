import { ScrollView } from "react-native";
import { inboxTree } from "../hooks/inboxTree";
import type { Thread, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { EmptyState, Page, TopBar } from "../ui/kit";
import { InboxRow } from "./InboxRows";

/** The chats put away (a task's stay with the task): each opens as before, and a long press brings it back or deletes it. */
export function ArchivedChatsPage({
  data,
  back,
  open,
  menu,
}: {
  data: Workspace;
  back: () => void;
  open: (thread: Thread) => void;
  menu: (thread: Thread) => void;
}) {
  const rows = inboxTree(data.threads, { routines: true, archived: true, tasks: false }, data.tasks);
  return (
    <Page>
      <TopBar title={t("archivedChats")} back={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        {rows.length ? (
          rows.map((node) => <InboxRow key={node.key} node={node} data={data} open={open} menu={menu} />)
        ) : (
          <EmptyState title={t("noArchivedChats")} body={t("noArchivedChatsBody")} icon="Archive" />
        )}
      </ScrollView>
    </Page>
  );
}
