import { Text, View } from "react-native";
import { ago } from "../format";
import type { Workspace } from "../hooks/useWorkspace";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import { AgentAvatar, ListGroup, OwnerAvatar, Spinner, useType } from "../ui/kit";
import { Markdown } from "../ui/Markdown";
import { makeStyles, useTheme } from "../ui/theme";
import type { TaskComment } from "./comments";

/** Earlier comments remain readable; new discussion belongs in the main session. */
export function Comments({ comments, data }: { comments?: TaskComment[]; data: Workspace }) {
  const type = useType();
  const theme = useTheme();
  const s = useStyles();
  if (!comments)
    return (
      <View style={s.loading}>
        <Spinner size={18} />
      </View>
    );
  if (!comments.length)
    return (
      <View style={s.empty}>
        <Icon name="MessageSquare" size={22} color={theme.fgSubtle} />
        <Text style={[type.rowTitle, s.center]}>{t("tkCommentsEmpty")}</Text>
        <Text style={[type.muted, s.center]}>{t("tkCommentsEmptyBody")}</Text>
      </View>
    );
  return (
    <ListGroup>
      {comments.map((comment) => {
        const agent = comment.by === "owner" ? undefined : data.agents.find((item) => item.id === comment.by);
        const name = comment.by === "owner" ? data.owner || t("tkYou") : (agent?.name ?? comment.by);
        return (
          <View key={comment.id} style={s.comment}>
            <View style={s.head}>
              {comment.by === "owner" ? (
                <OwnerAvatar name={name} size={24} />
              ) : (
                <AgentAvatar name={name} blob={agent?.blob} id={agent?.id ?? comment.by} size={24} />
              )}
              <Text style={[type.rowTitle, { flex: 1 }]} numberOfLines={1}>
                {name}
              </Text>
              <Text style={type.meta}>{ago(comment.at)}</Text>
            </View>
            <Markdown text={comment.text} />
          </View>
        );
      })}
    </ListGroup>
  );
}

const useStyles = makeStyles(() => ({
  loading: { padding: 24, alignItems: "center" },
  empty: { alignItems: "center", gap: 6, paddingVertical: 20, paddingHorizontal: 24 },
  center: { textAlign: "center" },
  comment: { gap: 6, paddingVertical: 10, paddingHorizontal: 14 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
}));
