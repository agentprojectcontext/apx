import { useState } from "react";
import { Linking, Text, View } from "react-native";
import { ago, ahead, sentenceCase, untilDay } from "../format";
import type { Task } from "../hooks/useWorkspace";
import { t } from "../i18n";
import type { TaskStage } from "../protocol";
import { Icon } from "../ui/Icon";
import { Button, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";
import { activeNow, looksAgain } from "./taskStands";

/** How many finished stages show before "See earlier stages". */
const LAST_DONE = 3;
const STATE = { done: "tkStageDone", doing: "tkStageDoing", pending: "tkStagePending" } as const;

/** The task's stages as a line of time: done, going on, and what is left. */
export function TaskProgress({
  task,
  stages,
  waits,
  onStage,
}: {
  task: Task;
  stages: TaskStage[];
  /** Since when it waits for the owner. */
  waits?: string | undefined;
  /** Opens the chat where a finished stage was done. */
  onStage?: ((stage: TaskStage) => void) | undefined;
}) {
  const type = useType();
  const s = useStyles();
  const [all, setAll] = useState(false);
  const done = stages.filter((stage) => stage.state === "done");
  const early = all ? [] : done.slice(0, Math.max(0, done.length - LAST_DONE));
  const shown = stages.filter((stage) => !early.includes(stage));
  const active = activeNow(task);
  const again = looksAgain(task);
  return (
    <View accessibilityLabel={t("tkProgress")}>
      <Text accessibilityRole="header" style={s.head}>
        {t("tkProgress")}
      </Text>
      <Line state="done" title={t("tkBegun")} when={task.created_at} last={!shown.length && !early.length && !active} />
      {early.length ? (
        <View style={s.more}>
          <Button
            label={early.length === 1 ? t("tkEarlierStageOne") : t("tkEarlierStages", { n: early.length })}
            size="sm"
            variant="secondary"
            onPress={() => setAll(true)}
          />
        </View>
      ) : null}
      {shown.map((stage, i) => (
        <Line
          key={stage.id}
          state={stage.state}
          title={stage.title}
          note={stage.note}
          when={stage.state === "done" ? (stage.done_at ?? stage.updated_at) : stage.updated_at}
          links={stage.evidence}
          {...(stage.state === "doing" && waits ? { waits } : {})}
          {...(stage.state === "done" && onStage ? { onOpen: () => onStage(stage) } : {})}
          last={i === shown.length - 1 && !active}
        />
      ))}
      {again ? <Line state="pending" title={t("tkLookAgain")} at={ahead(again)} last={false} /> : null}
      {active ? (
        <Line state="pending" title={t("tkTellEnd")} at={sentenceCase(untilDay(task.active_until).day)} last />
      ) : null}
      {stages.length || active ? null : <Text style={type.muted}>{t("tkNoStages")}</Text>}
    </View>
  );
}

function Line({
  state,
  title,
  note,
  at,
  when,
  links = [],
  waits,
  onOpen,
  last,
}: {
  state: TaskStage["state"];
  title: string;
  note?: string | undefined;
  /** When APX does it by itself. */
  at?: string;
  when?: string | undefined;
  links?: TaskStage["evidence"];
  waits?: string;
  onOpen?: () => void;
  last: boolean;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  return (
    <View style={s.stage}>
      <View style={s.rail}>
        <View style={[s.mark, state === "done" && s.markDone, state === "doing" && s.markDoing]}>
          {state === "done" ? <Icon name="Check" size={12} color={theme.accentFg} strokeWidth={2.6} /> : null}
        </View>
        {last ? null : <View style={s.line} />}
      </View>
      <View style={s.words}>
        <Text accessibilityLabel={`${title}, ${t(STATE[state])}`} style={[s.title, state === "pending" && s.pending]}>
          {title}
        </Text>
        {note ? <Text style={type.muted}>{note}</Text> : null}
        {links.map((link) =>
          link.kind === "url" && /^https?:/.test(link.ref) ? (
            <Text
              key={link.ref}
              accessibilityRole="link"
              style={s.link}
              onPress={() => void Linking.openURL(link.ref).catch(() => undefined)}
            >
              {link.label}
            </Text>
          ) : (
            <Text key={`${link.kind}:${link.ref}`} style={type.muted}>
              {link.label}
            </Text>
          ),
        )}
        {at ? <Text style={type.meta}>{at}</Text> : null}
        {waits ? (
          <Text style={type.meta}>{t("tkStageWaits", { when: ago(waits) })}</Text>
        ) : state === "pending" || !when ? null : (
          <View style={s.when}>
            <Text style={type.meta}>{ago(when)}</Text>
            {onOpen ? (
              <>
                <Text style={type.meta}>·</Text>
                <Text accessibilityRole="button" suppressHighlighting style={s.work} onPress={onOpen}>
                  {t("tkSeeInChat")}
                </Text>
              </>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  head: { color: theme.fg, fontSize: 16, fontWeight: "600", marginBottom: 12 },
  more: { paddingLeft: 32, paddingBottom: 14 },
  stage: { flexDirection: "row", gap: 12 },
  rail: { width: 20, alignItems: "center" },
  mark: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: theme.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  markDone: { backgroundColor: theme.accent, borderColor: theme.accent },
  markDoing: { borderColor: theme.fg, borderWidth: 5 },
  line: { flex: 1, width: 2, marginVertical: 2, backgroundColor: theme.border },
  words: { flex: 1, gap: 2, paddingBottom: 18 },
  title: { color: theme.fg, fontSize: 15, lineHeight: 20, fontWeight: "500" },
  pending: { color: theme.fgMuted, fontWeight: "400" },
  when: { flexDirection: "row", alignItems: "center", gap: 6 },
  work: { color: theme.fgMuted, fontSize: 13, paddingVertical: 4, textDecorationLine: "underline" },
  link: { color: theme.brand, fontSize: 13 },
}));
