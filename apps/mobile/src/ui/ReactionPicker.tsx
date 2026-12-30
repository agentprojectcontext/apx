import * as SecureStore from "expo-secure-store";
import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { t } from "../i18n";
import { type ApxClient, type Message, reactionOrder } from "../protocol";
import { flash } from "./Flash";
import { Fade } from "./kit";
import { makeStyles } from "./theme";

const key = "apx.recentReactions";
function recent() {
  try {
    return SecureStore.getItem(key);
  } catch {
    return null;
  }
}

export function ReactionPicker({
  client,
  message,
  close,
  compact,
}: {
  compact?: boolean;
  client: ApxClient;
  message: Message;
  close: () => void;
}) {
  const chosen = useRef(false);
  const s = useStyles();
  const mine = message.reactions?.find((r) => r.by === "owner")?.emoji;
  const [order] = useState(() => reactionOrder(recent(), mine));
  const [width, setWidth] = useState(0);
  const [content, setContent] = useState(0);
  const [offset, setOffset] = useState(0);
  const overflow = width ? content - width : 0;
  const choose = async (emoji: (typeof order)[number]) => {
    if (chosen.current) return;
    chosen.current = true;
    close();
    try {
      await client.call("threads.react", {
        thread: message.thread_id,
        message: message.id,
        emoji: mine === emoji ? null : emoji,
      });
    } catch {
      flash(t("couldNotChange"), "CircleX");
      return;
    }
    if (mine !== emoji) await SecureStore.setItemAsync(key, reactionOrder(recent(), emoji).join(",")).catch(() => {});
  };
  return (
    <View style={[s.row, !compact && s.sheet]}>
      <ScrollView
        testID="reaction-strip"
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        onContentSizeChange={setContent}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => setOffset(nativeEvent.contentOffset.x)}
      >
        {order.map((emoji) => (
          <Pressable
            key={emoji}
            accessibilityRole="button"
            accessibilityLabel={`${mine === emoji ? t("removeReaction") : t("reactAnswer")} ${emoji}`}
            accessibilityState={{ selected: mine === emoji }}
            style={[s.item, mine === emoji && s.selected]}
            onPress={() => void choose(emoji)}
          >
            <Text maxFontSizeMultiplier={1.1} style={s.emoji}>
              {emoji}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      {overflow > 1 && offset > 1 ? <Fade edge="left" /> : null}
      {overflow > 1 && offset < overflow - 1 ? <Fade edge="right" /> : null}
    </View>
  );
}
const useStyles = makeStyles((theme) => ({
  row: { height: 48, borderRadius: 24, overflow: "hidden" },
  sheet: { marginBottom: 8 },
  item: { width: 44, height: 48, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  selected: { backgroundColor: theme.brandSoft },
  emoji: { fontSize: 24 },
}));
