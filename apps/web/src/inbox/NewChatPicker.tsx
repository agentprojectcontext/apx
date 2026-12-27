import { Button, Icons, type SelectOption } from "@apx/ui";
import { Suspense, useMemo, useState } from "react";
import { writeNext } from "../chat/composer/writeNext.ts";
import { useAgentOptions } from "../common/pickers/agentOptions.tsx";
import { DEFAULT_PID, findProject, inProject, isListed, realProjectId } from "../data/identity.ts";
import { newChatId } from "../data/newChat.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { NewAgentDialog, NewGroupDialog, SearchSelect } from "../lazy.ts";
import { go, nav } from "../shell/nav.ts";
import { type NewChatProps, startChat } from "./NewChatMenu.tsx";

/** Agents the owner talked to lately, shown first. */
const RECENT = 5;

/**
 * "New chat with <agent>" picker around any trigger, with a search box: the agents used lately first, then all of
 * them by project. From the Inbox every project's agents are there (the chat goes to the agent's project); in a
 * project, its own and the super-agent. Under the list,
 * "New agent" makes one (in the project, or a global one) and opens a chat with it.
 *
 * Without `side`, the sidebar's picker (no project, opening the chat in the panel) opens beside the sidebar; the
 * others open below their button.
 */
export function NewChatPicker({ projectId, trigger, onStart, disabled, side, align }: NewChatProps) {
  const t = useT();
  const agents = useData((s) => s.agents);
  const threads = useData((s) => s.threads);
  const projects = useData((s) => s.projects);
  const pid = realProjectId(projectId);
  const all = useAgentOptions(projectId, !projectId, projectId ? "secretary" : "all");
  const [creating, setCreating] = useState(false);
  const [grouping, setGrouping] = useState(false);
  const beside = !projectId && !onStart;
  const home = findProject(projects, projectId ?? DEFAULT_PID);

  const options = useMemo<SelectOption[]>(() => {
    const offered = new Set(all.map((o) => o.value));
    const recent: string[] = [];
    for (const th of Object.values(threads)
      .filter((th) => isListed(th) && !th.engine && (!projectId || inProject(th, projectId)))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))) {
      const id = th.agent_ids[0];
      if (id && offered.has(id) && !recent.includes(id)) recent.push(id);
      if (recent.length === RECENT) break;
    }
    const byId = new Map(all.map((o) => [o.value, o]));
    return [
      ...recent.flatMap((id) => {
        const o = byId.get(id);
        return o
          ? [
              {
                ...o,
                value: `recent:${id}`,
                group: t("chat.recentAgents"),
                hint: [o.group, o.hint].filter(Boolean).join(" · "),
                keywords: `${o.keywords ?? ""} ${o.group ?? ""}`,
              },
            ]
          : [];
      }),
      ...all,
    ];
  }, [all, threads, projectId, t]);

  const pick = (value: string | null) => {
    if (!value) return;
    const id = value.startsWith("recent:") ? value.slice("recent:".length) : value;
    const agent = agents[id ?? ""];
    if (!agent) return;
    if (onStart) {
      const project = projectId ? pid : agent.project_id;
      const id = newChatId({ agent: agent.id, ...(project ? { project } : {}) });
      writeNext(id);
      onStart(id);
      return;
    }
    if (projectId) return startChat(agent, projectId);
    // From the sidebar: the chat belongs to the agent's project. It opens in the Chats tab open beside it only when it
    // is that project's; another project's Chats would put its own latest chat back, so it opens in the Inbox.
    const chat = newChatId({ agent: agent.id, ...(agent.project_id ? { project: agent.project_id } : {}) });
    writeNext(chat);
    const s = nav.get();
    if (s.view === "project" && s.projectTab === "chats" && !inProject(agent, s.projectId)) go.inboxThread(chat);
    else go.thread(chat);
  };

  // The combobox loads after the first paint; until then the button shows, without its list.
  return (
    <>
      <Suspense fallback={trigger}>
        <SearchSelect
          trigger={trigger}
          disabled={disabled}
          label={t("chat.newWith")}
          searchPlaceholder={t("pickers.searchAgent")}
          emptyLabel={t("pickers.noMatch")}
          value={null}
          options={options}
          onValueChange={pick}
          side={side ?? (beside ? "right" : "bottom")}
          align={align ?? (beside ? "start" : "end")}
          width={300}
          popupClassName="newchat"
          leaves
          footer={
            onStart || !home
              ? undefined
              : (close) => (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      leadingIcon={<Icons.Plus size={14} />}
                      title={t("team.new.title")}
                      onClick={() => {
                        close();
                        setCreating(true);
                      }}
                    >
                      {t("team.new.title")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      leadingIcon={<Icons.Users size={14} />}
                      onClick={() => {
                        close();
                        setGrouping(true);
                      }}
                    >
                      {t("group.new")}
                    </Button>
                  </>
                )
          }
        />
      </Suspense>
      {grouping && (
        <Suspense fallback={null}>
          <NewGroupDialog projectId={projectId} onClose={() => setGrouping(false)} />
        </Suspense>
      )}
      {creating && home && (
        <Suspense fallback={null}>
          <NewAgentDialog
            project={home}
            onClose={() => setCreating(false)}
            onCreated={(a) => {
              setCreating(false);
              startChat(a, projectId);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
