import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, Text, TextInput, View } from "react-native";
import { t } from "../../i18n";
import { type ApxClient, commentTree, type Message, type Result, receivedComment } from "../../protocol";
import { Icon } from "../Icon";
import { Button } from "../kit";
import { PersonAvatar } from "../PersonAvatar";
import { makeStyles, useTheme } from "../theme";

type Draft = Result<"contacts.suggestions.list">["suggestions"][number];

const wordsOf = (m: Message) =>
  m.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();

/**
 * One of the owner's posts: each comment with the reply that waits or was published hanging from it, then the comments
 * that answer it. Nothing is written to the post as a whole (DECISIONS.md#d-364).
 */
export function PostComments(props: {
  client: ApxClient;
  thread: string;
  messages: Message[];
  /** Who drafts the replies. */
  agent: string;
  /** Whether the account can publish them. */
  publishes: boolean;
}) {
  const s = useStyles();
  const { client, thread, messages, publishes } = props;
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [asked, setAsked] = useState(0);
  const count = messages.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when its messages change or one is decided
  useEffect(() => {
    let live = true;
    client.call("contacts.suggestions.list", { thread, state: "all", limit: 200 }).then(
      (r) => live && setDrafts([...r.suggestions].reverse()),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, thread, count, asked]);
  const { first, under } = useMemo(
    () =>
      commentTree(
        messages.filter((m) => m.author.kind === "person"),
        wordsOf,
      ),
    [messages],
  );
  const reload = useCallback(() => setAsked((n) => n + 1), []);
  const comment = (m: Message, on?: string) => {
    const c = receivedComment(wordsOf(m));
    const its = drafts.filter((d) => c && d.comment === c.id);
    const published = its.flatMap((d) => messages.filter((x) => x.id === d.message_id));
    const waiting = its.filter((d) => d.state === "pending");
    const answers = under.get(m.id) ?? [];
    const name = m.author.kind === "person" ? m.author.name : "";
    return (
      <View key={m.id} testID={`comment-${c?.id ?? m.id}`} style={s.comment}>
        <PersonAvatar person={m.author.kind === "person" ? m.author.id : undefined} name={name} size={on ? 26 : 32} />
        <View style={s.main}>
          <Text style={s.name}>{name}</Text>
          {c?.parent && c.parent !== on ? <Text style={s.quiet}>{t("postAnswersOther")}</Text> : null}
          <Text selectable style={s.words}>
            {c?.body ?? wordsOf(m)}
          </Text>
          {published.length || waiting.length || answers.length ? (
            <View style={s.replies}>
              {published.map((r) => (
                <View key={r.id}>
                  <Text style={s.name}>{r.author.kind === "agent" ? props.agent : t("you")}</Text>
                  <Text selectable style={s.words}>
                    {wordsOf(r)}
                  </Text>
                </View>
              ))}
              {waiting.map((d) => (
                <Reply key={d.id} draft={d} client={client} agent={props.agent} publishes={publishes} onDone={reload} />
              ))}
              {answers.map((a) => comment(a, c?.id))}
            </View>
          ) : null}
        </View>
      </View>
    );
  };
  return (
    <ScrollView
      style={s.list}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      {publishes ? null : <Text style={s.quiet}>{t("postNoKey")}</Text>}
      {first.map((m) => comment(m))}
    </ScrollView>
  );
}

/** What the agent would answer to one comment: published as it is or edited, only when the owner says so. */
function Reply(props: { draft: Draft; client: ApxClient; agent: string; publishes: boolean; onDone(): void }) {
  const s = useStyles();
  const theme = useTheme();
  const { draft, client } = props;
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState(false);
  const editing = text !== undefined;
  const words = (text ?? draft.text).trim();
  const decide = async (publish: boolean) => {
    setBusy(true);
    try {
      if (publish) {
        const { delivery } = await client.call("contacts.suggestions.send", {
          id: draft.id,
          ...(editing ? { text: words } : {}),
        });
        if (delivery.error) Alert.alert(t("postNotPublished"), delivery.error);
      } else await client.call("contacts.suggestions.discard", { id: draft.id });
    } catch (error) {
      Alert.alert(t("postNotPublished"), error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
    props.onDone();
  };
  return (
    <View style={s.draft}>
      <View style={s.head}>
        <Icon name="Sparkles" size={14} color={theme.fgMuted} />
        <Text style={s.quiet}>{t(draft.text ? "postDraft" : "postNoDraft", { agent: props.agent })}</Text>
      </View>
      {editing ? (
        <TextInput
          accessibilityLabel={t("postReply")}
          multiline
          autoFocus
          maxLength={2200}
          value={text}
          onChangeText={setText}
          style={s.input}
        />
      ) : (
        <Text selectable style={draft.text ? s.words : s.quiet}>
          {draft.text || draft.error}
        </Text>
      )}
      <View style={s.actions}>
        {draft.text || editing ? (
          <Button
            label={t("postPublish")}
            size="sm"
            disabled={!words || !props.publishes || busy}
            onPress={() => void decide(true)}
          />
        ) : null}
        <Button
          label={t(editing ? "cancel" : draft.text ? "postEdit" : "postWrite")}
          size="sm"
          variant="secondary"
          onPress={() => setText(editing ? undefined : draft.text)}
        />
        {editing ? null : (
          <Button label={t("postDrop")} size="sm" variant="ghost" disabled={busy} onPress={() => void decide(false)} />
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  list: { flex: 1 },
  content: { gap: 20, padding: 16, paddingBottom: 32 },
  comment: { flexDirection: "row", gap: 10 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  name: { color: c.fg, fontSize: 13, fontWeight: "600" },
  words: { color: c.fg, fontSize: 15, lineHeight: 21 },
  quiet: { flexShrink: 1, color: c.fgMuted, fontSize: 13, lineHeight: 18 },
  replies: { gap: 14, marginTop: 8, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: c.border },
  draft: { gap: 8, padding: 12, borderRadius: 14, backgroundColor: c.surface },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  input: {
    minHeight: 72,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.border,
    color: c.fg,
    fontSize: 15,
    textAlignVertical: "top",
  },
}));
