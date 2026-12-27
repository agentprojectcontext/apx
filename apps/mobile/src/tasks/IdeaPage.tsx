import { useState } from "react";
import { View } from "react-native";
import { taskTalk } from "../hooks/taskTalk";
import { useTaskDetail } from "../hooks/useTaskDetail";
import { t } from "../i18n";
import { Page, Screen, TopBar } from "../ui/kit";
import { makeStyles } from "../ui/theme";
import { Description, EditableText } from "./EditableText";
import type { TaskPageProps } from "./KeptTask";
import { StartSheet } from "./StartSheet";
import { TaskAsked } from "./TaskAsked";
import { TaskFoot } from "./TaskFoot";
import { failAlert } from "./TaskMenu";
import { TaskMore } from "./TaskMore";
import { SaidCard } from "./TaskNote";
import { TaskStateBar } from "./TaskState";
import { TaskTile } from "./TaskTile";

/** An idea is a title and a line, and starting it; a proposal, what an agent would do, and accepting it. */
export function IdeaPage({ task, data, back, actions, openThread, talk }: TaskPageProps) {
  const s = useStyles();
  const [menu, setMenu] = useState(false);
  const [starting, setStarting] = useState(false);
  const { detail } = useTaskDetail(task.id, task.activity_at, actions.detail);
  const open = task.state === "open";
  const update = (patch: { title?: string; description?: string }) =>
    void actions.update(task.id, patch).catch(failAlert(task.title));
  return (
    <Page composer>
      <TopBar
        title={t(task.proposed ? "tkProposed" : "tkIdea")}
        back={back}
        actions={[{ icon: "MoreHorizontal", label: t("tkMore"), onPress: () => setMenu(true) }]}
      />
      <Screen gap={18}>
        <View style={s.top}>
          <View style={s.head}>
            <TaskTile task={task} size={44} />
            <View style={s.name}>
              <EditableText
                key={`title-${task.id}`}
                value={task.title}
                label={t("tkTitle")}
                placeholder={t("tkTitleHint")}
                maxLength={200}
                textStyle={s.title}
                save={(title) => {
                  const next = title.trim();
                  if (next && next !== task.title) update({ title: next });
                }}
              />
            </View>
          </View>
          <TaskStateBar task={task} actions={actions} onStart={() => setStarting(true)} />
        </View>
        {open && task.proposed ? <SaidCard title={t("tkProposalHead")} text={t("tkProposalBody")} /> : null}
        <Description
          key={`description-${task.id}`}
          title={t(task.proposed ? "tkWouldDo" : "tkTheIdea")}
          task={task}
          save={(description) => update({ description })}
        />
        <TaskAsked
          asked={task.asked ?? []}
          openThread={openThread}
          agentName={(id) => data.agents.find((agent) => agent.id === id)?.name ?? ""}
        />
      </Screen>
      <TaskFoot task={task} talk={taskTalk(task, data, detail)} onOpen={({ thread }) => talk(thread)} />
      {starting ? (
        <StartSheet task={task} data={data} start={actions.start} onClose={() => setStarting(false)} />
      ) : null}
      {menu ? (
        <TaskMore
          task={task}
          data={data}
          actions={actions}
          chats={detail?.sessions ?? []}
          openThread={openThread}
          onClose={() => setMenu(false)}
          onDeleted={back}
        />
      ) : null}
    </Page>
  );
}

const useStyles = makeStyles((theme) => ({
  top: { gap: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  name: { flex: 1 },
  title: { color: theme.fg, fontSize: 20, fontWeight: "600", lineHeight: 26 },
}));
