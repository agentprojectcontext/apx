// What the owner said that asked for a task or changed it, word for word and to whom (Task.asked).
import { useState } from "react";
import { Text, View } from "react-native";
import { ago } from "../format";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { Button, Card, useType } from "../ui/kit";
import { makeStyles, useTheme } from "../ui/theme";

/** The original request stays visible before further owner additions are expanded. */
const SHOWN = 3;

export type Asked = { text: string; at: string; by: string; message_id?: string; thread_id?: string };

export function TaskAsked({
  asked,
  agentName,
  openThread,
}: {
  asked: Asked[];
  agentName: (id: string) => string;
  openThread: (id: string, message?: string) => void;
}) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  const [all, setAll] = useState(false);
  if (!asked.length) return null;
  const shown = all ? asked : asked.slice(0, SHOWN);
  return (
    <Card style={s.card}>
      <View style={s.head}>
        <Icon name="Quote" size={13} color={theme.fgMuted} />
        <Text style={[type.meta, { flex: 1 }]}>{t("tkAsked")}</Text>
      </View>
      {shown.map((said) => (
        <View key={`${said.at}-${said.message_id ?? said.text.slice(0, 20)}`} style={s.said}>
          <Text style={s.words}>{said.text}</Text>
          <Text style={type.meta}>
            {agentName(said.by) ? t("tkAskedTo", { when: ago(said.at), agent: agentName(said.by) }) : ago(said.at)}
          </Text>
          {said.thread_id && said.message_id ? (
            <Button
              label={t("tkSourceChat")}
              size="sm"
              variant="secondary"
              onPress={() => {
                if (said.thread_id && said.message_id) openThread(said.thread_id, said.message_id);
              }}
            />
          ) : null}
        </View>
      ))}
      {asked.length > shown.length ? (
        <Button
          label={t("tkAskedAll", { n: asked.length })}
          size="sm"
          variant="secondary"
          style={s.more}
          onPress={() => setAll(true)}
        />
      ) : null}
    </Card>
  );
}

export function TaskContactUpdates({
  updates,
}: {
  updates: { at: string; summary: string; when?: string; details?: string }[];
}) {
  const type = useType();
  const s = useStyles();
  const [all, setAll] = useState(false);
  if (!updates.length) return null;
  const shown = all ? updates : updates.slice(-3);
  return (
    <Card style={s.card}>
      <Text style={type.meta}>{t("tkContactUpdates")}</Text>
      {shown.map((update) => (
        <View key={`${update.at}-${update.summary}`} style={s.said}>
          <Text style={s.words}>{[update.summary, update.when, update.details].filter(Boolean).join("\n")}</Text>
          <Text style={type.meta}>{ago(update.at)}</Text>
        </View>
      ))}
      {updates.length > shown.length ? (
        <Button
          label={t("tkAskedAll", { n: updates.length })}
          size="sm"
          variant="secondary"
          onPress={() => setAll(true)}
        />
      ) : null}
    </Card>
  );
}

const useStyles = makeStyles((theme) => ({
  card: { gap: 8, paddingTop: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingLeft: 4 },
  said: { gap: 2, paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: theme.borderStrong },
  words: { color: theme.fg, fontSize: 15, lineHeight: 21 },
  more: { alignSelf: "flex-start" },
}));
