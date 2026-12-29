import { useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../i18n";
import { type ApxClient, type Message, OWNER_REACTIONS } from "../protocol";
import { flash } from "./Flash";
import { makeStyles } from "./theme";

export function ReactionPicker({ client, message, close }: { client: ApxClient; message: Message; close: () => void }) {
  const chosen = useRef(false);
  const s = useStyles();
  const mine = message.reactions?.find((r) => r.by === "owner")?.emoji;
  return (
    <View style={s.row}>
      {OWNER_REACTIONS.map((emoji) => (
        <Pressable
          key={emoji}
          accessibilityRole="button"
          accessibilityLabel={`${mine === emoji ? t("removeReaction") : t("reactAnswer")} ${emoji}`}
          accessibilityState={{ selected: mine === emoji }}
          style={[s.item, mine === emoji && s.selected]}
          onPress={() => {
            if (chosen.current) return;
            chosen.current = true;
            close();
            void client
              .call("threads.react", {
                thread: message.thread_id,
                message: message.id,
                emoji: mine === emoji ? null : emoji,
              })
              .catch(() => flash(t("couldNotChange"), "CircleX"));
          }}
        >
          <Text style={s.emoji}>{emoji}</Text>
        </Pressable>
      ))}
    </View>
  );
}
const useStyles = makeStyles((theme) => ({
  row: { flexDirection: "row", justifyContent: "space-evenly", flexWrap: "wrap", paddingBottom: 8 },
  item: { width: 46, height: 48, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  selected: { backgroundColor: theme.brandSoft },
  emoji: { fontSize: 24 },
}));
