import { useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { t } from "../../i18n";
import type { ApxClient } from "../../protocol";
import { Icon } from "../Icon";
import { Button } from "../kit";
import { makeStyles, useTheme } from "../theme";

/**
 * Under the last message of a chat with someone else whose answer failed: what the owner can do. The turn above says
 * why. Nothing goes out until they press.
 */
export function FailedAnswer({
  client,
  thread,
  agent,
  name,
  alone,
  model,
  onModel,
}: {
  client: ApxClient;
  thread: string;
  agent: string;
  name: string;
  /** The agent answers by itself once the limit that stopped it lifts. */
  alone: boolean;
  model: string;
  onModel: () => void;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [busy, setBusy] = useState<"again" | "send">();
  /** The owner's own words, while they write them; undefined while they have not asked to. */
  const [words, setWords] = useState<string>();
  const run = async (which: "again" | "send", work: () => Promise<unknown>) => {
    setBusy(which);
    try {
      await work();
      // Its card goes when the answer arrives; the button stays busy until then.
    } catch (error) {
      setBusy(undefined);
      Alert.alert(t("failedNotSent"), error instanceof Error ? error.message : String(error));
    }
  };
  const text = words?.trim();
  return (
    <View style={s.card}>
      <View style={s.line}>
        <Icon name="TriangleAlert" size={15} color={theme.warning} />
        <Text style={s.title}>{t("failedTitle", { agent, name })}</Text>
      </View>
      {alone ? <Text style={s.hint}>{t("failedAlone", { agent })}</Text> : null}
      {words === undefined ? (
        <>
          <View style={s.actions}>
            <Button
              size="sm"
              label={t("failedAgain")}
              busy={busy === "again"}
              disabled={Boolean(busy)}
              onPress={() => void run("again", () => client.call("channels.answer_again", { thread }))}
            />
            <Button
              size="sm"
              variant="secondary"
              label={t("failedWrite")}
              disabled={Boolean(busy)}
              onPress={() => setWords("")}
            />
          </View>
          <Button size="sm" variant="ghost" label={t("failedModel", { model })} onPress={onModel} style={s.model} />
        </>
      ) : (
        <>
          <TextInput
            autoFocus
            multiline
            accessibilityLabel={t("failedYours", { name })}
            placeholder={t("failedYours", { name })}
            placeholderTextColor={theme.fgSubtle}
            value={words}
            onChangeText={setWords}
            style={s.input}
          />
          <View style={s.actions}>
            <Button
              size="sm"
              label={t("failedSend", { name })}
              busy={busy === "send"}
              disabled={Boolean(busy) || !text}
              onPress={() => text && void run("send", () => client.call("channels.send", { thread, text }))}
            />
            <Button
              size="sm"
              variant="secondary"
              label={t("cancel")}
              disabled={Boolean(busy)}
              onPress={() => setWords(undefined)}
            />
          </View>
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  card: {
    gap: 10,
    padding: 14,
    marginTop: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, color: theme.fg, fontSize: 14, fontWeight: "600" },
  hint: { color: theme.fgMuted, fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  model: { alignSelf: "flex-start" },
  input: {
    minHeight: 72,
    maxHeight: 160,
    padding: 12,
    borderRadius: 14,
    backgroundColor: theme.fill,
    color: theme.fg,
    fontSize: 15,
    textAlignVertical: "top",
  },
}));
