import { View } from "react-native";
import { t } from "../i18n";
import { Icon } from "./Icon";
import { useTheme } from "./theme";

/** Before the title of a chat that is a task's work, wherever chats are listed. */
export function TaskMark({ size = 12 }: { size?: number }) {
  const theme = useTheme();
  return (
    <View testID="task-mark" accessible accessibilityRole="image" accessibilityLabel={t("tkTypeTask")}>
      <Icon name="ListChecks" size={size} color={theme.fgMuted} />
    </View>
  );
}
