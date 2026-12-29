import { useState } from "react";
import { Text, View } from "react-native";
import { t } from "../../i18n";
import type { ApxClient, Message } from "../../protocol";
import { flash } from "../Flash";
import { Button } from "../kit";
import { makeStyles } from "../theme";

type Reaction = NonNullable<Message["reactions"]>[number];
export function ReactionGuide({
  message,
  guide,
  client,
}: {
  message: Message;
  guide: NonNullable<Reaction["guide"]>;
  client: ApxClient;
}) {
  const s = useStyles();
  const [busy, setBusy] = useState(false);
  const choose = async (explain: boolean) => {
    setBusy(true);
    try {
      await client.call("threads.reaction_guide", { thread: message.thread_id, message: message.id, explain });
    } catch {
      flash(t("couldNotChange"), "CircleX");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={s.card} accessibilityLiveRegion="polite">
      <Text style={s.name}>{guide.name}</Text>
      {guide.explained ? (
        <>
          <Text style={s.body}>{t("reactionThumbs")}</Text>
          <Text style={s.body}>{t("reactionOther")}</Text>
        </>
      ) : (
        <>
          <Text style={s.body}>{t("reactionIntro")}</Text>
          <View style={s.buttons}>
            <Button size="sm" disabled={busy} label={t("reactionYes")} onPress={() => void choose(true)} />
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              label={t("reactionNo")}
              onPress={() => void choose(false)}
            />
          </View>
        </>
      )}
    </View>
  );
}
const useStyles = makeStyles((theme) => ({
  card: {
    gap: 8,
    marginTop: 8,
    padding: 14,
    backgroundColor: theme.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  name: { fontWeight: "600", fontSize: 14, color: theme.fg },
  body: { fontSize: 15, lineHeight: 21, color: theme.fg },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
}));
