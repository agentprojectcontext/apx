import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { dueWhen } from "../format";
import type { Task, Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { DateSheet } from "../ui/DateSheet";
import { Icon } from "../ui/Icon";
import { AgentAvatar, BottomSheet, Button, ListGroup, ListRow, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { assignableAgents, taskValues } from "./fields";
import { FieldSheet } from "./TaskFields";
import { failAlert, type TaskActions } from "./TaskMenu";
import { momentOf } from "./when";

/** A proposal that only keeps an idea starts no work. */
export const onlyKeeps = (task: Task) => Boolean(task.proposed && task.proposal_intent === "capture");

/** Turning an idea or a person's request into a task, or accepting a proposal: who does it and, when it has none, what is to be done. */
export function StartSheet({
  task,
  data,
  start,
  later = false,
  onClose,
  onStarted,
}: {
  task: Task;
  data: Workspace;
  start: TaskActions["start"];
  /** Opens on the day it is to start. */
  later?: boolean;
  onClose: () => void;
  onStarted?: () => void;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const keeps = onlyKeeps(task);
  // What a person asked comes with no project: picking one brings the agents that work there.
  const asks = task.kind === "commitment" && !task.project_id && data.projects.length > 0;
  const [project, setProject] = useState(task.project_id);
  const [placing, setPlacing] = useState(false);
  const agents = assignableAgents(data.agents, project).filter((agent) => agent.id !== task.reviewer);
  // One the owner starts asks only for a yes: the super-agent does it unless they pick somebody else.
  const usual = task.proposed ? undefined : agents.find((agent) => agent.kind === "secretary");
  const [picked, setPicked] = useState((agents.find((agent) => agent.id === task.assignee) ?? usual)?.id);
  const [text, setText] = useState("");
  const [day, setDay] = useState<string>();
  const [picking, setPicking] = useState(later);
  const [busy, setBusy] = useState(false);
  const described = Boolean(task.description?.trim());
  // The owner's own idea is often a title and a line: that is enough to start it.
  const ready = keeps || Boolean(picked && (!task.proposed || described || text.trim()));
  const go = () => {
    setBusy(true);
    start(
      task,
      keeps
        ? {}
        : {
            ...(picked && picked !== task.assignee ? { assignee: picked } : {}),
            ...(asks && project ? { project } : {}),
            ...(!described && text.trim() ? { description: text.trim() } : {}),
            ...(day ? { start_at: momentOf(day).toISOString() } : {}),
          },
    )
      .then(() => {
        onStarted?.();
        onClose();
      })
      .catch(failAlert(task.title))
      .finally(() => setBusy(false));
  };
  if (picking)
    return <DateSheet title={t("tkStartsLabel")} value={day} onPick={setDay} onClose={() => setPicking(false)} />;
  if (placing)
    return (
      <FieldSheet
        field="project"
        data={data}
        value={{ ...taskValues(task), project }}
        onChange={(patch) => {
          setProject(patch.project ?? undefined);
          setPicked(undefined);
        }}
        onClose={() => setPlacing(false)}
      />
    );
  return (
    <BottomSheet title={task.title} onClose={onClose}>
      <View style={s.body}>
        {keeps ? <Text style={type.muted}>{t("tkKeepsOnly")}</Text> : null}
        {keeps || described ? null : (
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={t("tkBrief")}
            placeholderTextColor={theme.fgSubtle}
            accessibilityLabel={t("tkBrief")}
            multiline
            maxLength={10_000}
            style={s.input}
          />
        )}
        {keeps ? null : (
          <>
            {asks ? (
              <ListGroup>
                <ListRow
                  label={t("tkProject")}
                  leading={<Icon name="Folder" size={18} color={theme.fgMuted} />}
                  detail={data.projects.find((item) => item.id === project)?.name ?? t("defaultProject")}
                  onPress={() => setPlacing(true)}
                />
              </ListGroup>
            ) : null}
            <Text style={type.meta}>{t("tkAssignee")}</Text>
            <ListGroup>
              {agents.map((agent) => (
                <ListRow
                  key={agent.id}
                  label={agent.name}
                  leading={<AgentAvatar name={agent.name} blob={agent.blob} id={agent.id} size={28} />}
                  chevron={false}
                  trailing={picked === agent.id ? <Icon name="Check" size={16} color={theme.brand} /> : null}
                  onPress={() => setPicked(agent.id)}
                />
              ))}
            </ListGroup>
            <ListGroup>
              <ListRow
                label={t("tkStartsLabel")}
                leading={<Icon name="Calendar" size={18} color={theme.fgMuted} />}
                detail={day ? dueWhen(momentOf(day).toISOString()) : t("tkStartsNow")}
                onPress={() => setPicking(true)}
              />
            </ListGroup>
          </>
        )}
        <Button
          label={t(keeps ? "tkKeep" : day ? "tkSchedule" : task.proposed ? "tkAccept" : "tkStart")}
          busy={busy}
          disabled={!ready}
          onPress={go}
          style={s.go}
        />
      </View>
    </BottomSheet>
  );
}

const useStyles = makeStyles((theme) => ({
  body: { gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  input: {
    minHeight: 72,
    padding: 12,
    borderRadius: 14,
    backgroundColor: theme.fillStrong,
    color: theme.fg,
    fontSize: 15,
    textAlignVertical: "top",
  },
  go: { alignSelf: "stretch", marginTop: 4 },
}));
