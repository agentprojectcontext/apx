import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../../i18n";
import { makeStyles } from "../theme";

const SHOWN_MS = 6000;

/** What was just done, with a moment to take it back. */
export function UndoBar({ text, onUndo, onGone }: { text: string; onUndo: () => void; onGone: () => void }) {
  const s = useStyles();
  useEffect(() => {
    const timer = setTimeout(onGone, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [onGone]);
  return (
    <View style={s.bar} accessibilityLiveRegion="polite">
      <Text numberOfLines={1} style={s.text}>
        {text}
      </Text>
      <Pressable accessibilityRole="button" hitSlop={12} onPress={onUndo}>
        <Text style={s.undo}>{t("undo")}</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  bar: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceRaised,
    elevation: 8,
  },
  text: { flex: 1, color: theme.fg, fontSize: 14 },
  undo: { color: theme.brandSoftFg, fontSize: 14, fontWeight: "600" },
}));
