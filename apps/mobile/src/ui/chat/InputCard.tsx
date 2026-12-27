import { useContext, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { needsComputerReview } from "../../approvalReview";
import { AnswerVisibility } from "../../chat/answerVisibility";
import { type Key, t } from "../../i18n";
import type { Answer, ApxClient, Message } from "../../protocol";
import { BrowserHelp, BrowserReview } from "../BrowserReview";
import { Icon, type IconName } from "../Icon";
import { Button, Tag } from "../kit";
import { makeStyles, useTheme } from "../theme";
import { hostPath } from "./blocks";
import { CompactRow } from "./CompactRow";
import { LiveBrowser } from "./LiveBrowser";

type InputPart = Extract<Message["parts"][number], { type: "input" }>;
type Settled = Exclude<InputPart["state"], "pending">;
export type Respond = (input: string, answer: Answer) => Promise<void>;

/** A confirmation with no tool and no folders: the agent proposes an action and the owner accepts it or not. */
const isAction = (part: InputPart) => part.kind === "confirm" && !part.tool && !part.folders;
const DONE: Record<Settled, { label: Key; icon: IconName }> = {
  approved: { label: "inputApproved", icon: "Check" },
  answered: { label: "answered", icon: "Check" },
  denied: { label: "inputDenied", icon: "X" },
  expired: { label: "inputExpired", icon: "Clock" },
  withdrawn: { label: "withdrawn", icon: "RotateCcw" },
};
const SCOPE: Partial<Record<string, Key>> = {
  session: "inputSessionScope",
  always: "inputAgentScope",
  project: "inputProjectScope",
  tab: "browserTab",
  turn: "browserTurn",
};
/** A long patch shows its start; the rest is on the computer. */
const DIFF_LINES = 40;

/** An agent waiting for the owner: approve or decline, or answer. Once settled, one line that opens. */
export function InputCard({ part, respond, client }: { part: InputPart; respond: Respond; client?: ApxClient }) {
  if (part.state === "pending" && part.login)
    return <LoginCard key={part.input_id} part={{ ...part, login: part.login }} client={client} respond={respond} />;
  if (part.state === "pending" && part.tab)
    return <TabCard key={part.input_id} part={{ ...part, tab: part.tab }} client={client} respond={respond} />;
  return part.state === "pending" ? (
    <PendingInput part={part} respond={respond} />
  ) : (
    <SettledInput part={part} state={part.state} />
  );
}

function SettledInput({ part, state }: { part: InputPart; state: Settled }) {
  const s = useStyles();
  const action = isAction(part);
  const what =
    part.tool === "browser_evaluate"
      ? t("browserTitle")
      : part.tab
        ? t("inputAskedTab")
        : part.folders
          ? t("inputAskedFolder")
          : action
            ? t("inputAskedAction")
            : part.kind === "confirm"
              ? t("inputAsked", { tool: part.tool ?? t("inputAnAction") })
              : t("inputAskedQuestion");
  const scope = part.approval_scope ? SCOPE[part.approval_scope] : undefined;
  const outcome = [t(action && state === "approved" ? "inputAccepted" : DONE[state].label), scope ? t(scope) : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <CompactRow title={what} summary={outcome} icon={part.kind === "confirm" ? "Hand" : "MessageCircle"} compact>
      <View style={s.settledBody}>
        <Text style={s.prompt}>{part.tool === "browser_evaluate" ? t("browserTitle") : part.prompt}</Text>
        <Detail part={part} />
        {part.answer ? (
          <Text selectable style={s.help}>
            “{part.answer}”
          </Text>
        ) : null}
      </View>
    </CompactRow>
  );
}

/** What the call would do: the file's patch when the core could make one, else its arguments. */
function Detail({ part }: { part: InputPart }) {
  const theme = useTheme();
  const s = useStyles();
  const change = part.change;
  if (part.deletion) return <Deletion deletion={part.deletion} />;
  if (part.tool === "browser_evaluate" && part.browser)
    return <BrowserReview review={part.browser} source={part.detail ?? ""} />;
  if (!change)
    return part.detail ? (
      <Text selectable numberOfLines={part.tool === "browser_evaluate" ? undefined : 6} style={s.code}>
        {part.detail}
      </Text>
    ) : null;
  const lines = (change.diff ?? "").split("\n");
  return (
    <View style={s.change}>
      <View style={s.file}>
        <Icon name="FileText" size={14} color={theme.fgMuted} />
        <Text numberOfLines={1} ellipsizeMode="middle" style={s.path}>
          {change.path}
        </Text>
        {change.status === "A" ? <Tag tone="brand">{t("changesNew")}</Tag> : null}
        {change.added != null ? <Text style={[s.stat, { color: theme.brand }]}>+{change.added}</Text> : null}
        {change.removed != null ? <Text style={[s.stat, { color: theme.danger }]}>−{change.removed}</Text> : null}
      </View>
      {change.diff ? (
        <View style={s.diff}>
          {lines.slice(0, DIFF_LINES).map((line, index) => (
            <Text
              // biome-ignore lint/suspicious/noArrayIndexKey: a patch's lines never reorder
              key={index}
              numberOfLines={1}
              style={[
                s.diffLine,
                line.startsWith("+") && !line.startsWith("+++") && { color: theme.brand },
                line.startsWith("-") && !line.startsWith("---") && { color: theme.danger },
                line.startsWith("@@") && { color: theme.info },
              ]}
            >
              {line || " "}
            </Text>
          ))}
          {lines.length > DIFF_LINES || change.truncated ? <Text style={s.diffLine}>…</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** A deletion card: what goes as a list, the agent's reason as it said it, and the command folded away. */
function Deletion({ deletion }: { deletion: NonNullable<InputPart["deletion"]> }) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <View style={s.deletion}>
      {deletion.items.map((item) => (
        <View key={item} style={s.gone}>
          <Text style={s.bullet}>•</Text>
          <Text style={s.goneText}>{item}</Text>
        </View>
      ))}
      {deletion.reason ? <Text style={s.reason}>{t("deletionWhy", { reason: deletion.reason })}</Text> : null}
      <Button
        size="sm"
        variant="secondary"
        icon={open ? "ChevronDown" : "ChevronRight"}
        label={t("seeCommand")}
        accessibilityExpanded={open}
        onPress={() => setOpen((value) => !value)}
        style={s.toggle}
      />
      {open ? (
        <Text selectable style={s.command}>
          {deletion.command}
        </Text>
      ) : null}
    </View>
  );
}

// Credentials never pass through the chat answer or its draft.
function LoginCard({
  part,
  client,
  respond,
}: {
  part: InputPart & { login: NonNullable<InputPart["login"]> };
  client?: ApxClient;
  respond: Respond;
}) {
  const theme = useTheme();
  const s = useStyles();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const visibility = useContext(AnswerVisibility);
  const row = useRef<View>(null);
  useEffect(() => {
    const current = row.current;
    return () => visibility?.blur(current);
  }, [visibility]);
  const required = part.login.kind === "username";
  const ready = !!client && !!password && (!required || !!username.trim());
  const submit = async (save: boolean | null) => {
    if (lock.current || (save !== null && !ready)) return;
    lock.current = true;
    setBusy(true);
    setPassword("");
    try {
      if (save === null) await respond(part.input_id, { text: t("inputSkipped") });
      else if (client) await client.call("secrets.provide_login", { input: part.input_id, username, password, save });
      setUsername("");
    } catch {
      lock.current = false;
      setBusy(false);
      Alert.alert(t("couldNotAnswer"));
    }
  };
  const field = {
    style: [s.replyInput, { flex: 0 }],
    editable: !busy,
    autoCorrect: false,
    autoCapitalize: "none" as const,
    placeholderTextColor: theme.fgSubtle,
    onFocus: () => visibility?.focus(row.current),
    onBlur: () => visibility?.blur(row.current),
  };
  const user = t(required ? "loginUser" : "loginOptional");
  return (
    <View style={s.card}>
      <Text style={s.prompt}>{part.login.origin}</Text>
      {client ? (
        <>
          <Text style={s.help}>{part.prompt}</Text>
          <View ref={row} collapsable={false} onLayout={visibility?.reveal} style={{ gap: 8 }}>
            <TextInput
              {...field}
              accessibilityLabel={user}
              placeholder={user}
              autoComplete="username"
              value={username}
              onChangeText={setUsername}
            />
            <TextInput
              {...field}
              accessibilityLabel={t("loginPass")}
              placeholder={t("loginPass")}
              secureTextEntry
              autoComplete="current-password"
              value={password}
              onChangeText={setPassword}
            />
            <Button size="md" label={t("loginOnce")} disabled={!ready || busy} onPress={() => void submit(false)} />
          </View>
          <Button
            size="md"
            variant="secondary"
            label={t("loginSave")}
            disabled={!ready || busy}
            onPress={() => void submit(true)}
          />
        </>
      ) : (
        <Text style={s.help}>{t("loginDesktop")}</Text>
      )}
      <Button size="md" variant="secondary" label={t("inputSkip")} disabled={busy} onPress={() => void submit(null)} />
    </View>
  );
}

/** An agent needs the owner in a page of the computer's browser: they enter that very tab from the phone. */
function TabCard({
  part,
  respond,
  client,
}: {
  part: InputPart & { tab: NonNullable<InputPart["tab"]> };
  respond: Respond;
  client?: ApxClient | undefined;
}) {
  const s = useStyles();
  const [busy, setBusy] = useState<"enter" | "done" | "no">();
  const [inside, setInside] = useState<string>();
  const title = part.tab.title || hostPath(part.tab.url);
  // Their own Chrome and an agent's whole computer are shown by the computer itself.
  const here = client && !part.tab.environment;
  const run = async (what: "enter" | "done" | "no", work: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await work();
    } catch {
      Alert.alert(t(what === "enter" ? "liveLost" : "couldNotAnswer"));
    }
    setBusy(undefined);
  };
  return (
    <View style={s.card}>
      <View style={s.top}>
        <Tag tone="info">{t("inputTabTitle")}</Tag>
        <Text style={s.state}>{t("waitsForYou")}</Text>
      </View>
      <Text style={s.prompt}>{part.prompt}</Text>
      <Text numberOfLines={1} style={s.help}>
        {title}
      </Text>
      {here ? (
        <Button
          size="md"
          label={t("liveEnter")}
          busy={busy === "enter"}
          disabled={Boolean(busy)}
          onPress={() =>
            void run("enter", async () => {
              setInside((await client.call("browser.enter", { input: part.input_id })).tab);
            })
          }
        />
      ) : (
        <Text style={s.help}>{t("liveOnComputer")}</Text>
      )}
      <View style={s.actions}>
        <Button
          size="md"
          variant="secondary"
          label={t("done")}
          busy={busy === "done"}
          disabled={Boolean(busy)}
          onPress={() => void run("done", () => respond(part.input_id, { text: t("done") }))}
        />
        <Button
          size="md"
          variant="ghost"
          label={t("liveNotNow")}
          busy={busy === "no"}
          disabled={Boolean(busy)}
          onPress={() => void run("no", () => respond(part.input_id, { text: t("liveNotNow") }))}
        />
      </View>
      {inside && client ? (
        <LiveBrowser
          client={client}
          tab={inside}
          title={title}
          reason={part.prompt}
          onClose={() => setInside(undefined)}
        />
      ) : null}
    </View>
  );
}

function PendingInput({ part, respond }: { part: InputPart; respond: Respond }) {
  const theme = useTheme();
  const s = useStyles();
  const [busy, setBusy] = useState<string>();
  const [reply, setReply] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const visibility = useContext(AnswerVisibility);
  const replyRow = useRef<View>(null);
  useEffect(() => {
    const row = replyRow.current;
    return () => visibility?.blur(row);
  }, [visibility]);
  const action = isAction(part);
  const computerReview = needsComputerReview(part);
  const scopes = computerReview ? undefined : part.approval_scopes;
  const many = (part.folders?.length ?? 0) > 1;
  const answer = (key: string, value: Answer) => {
    setBusy(key);
    respond(part.input_id, value)
      .catch((error) => Alert.alert(t("couldNotAnswer"), error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(undefined));
  };
  const button = (key: string, label: Key, value: Answer, primary = false) => (
    <Button
      key={key}
      size="md"
      variant={primary ? "primary" : "secondary"}
      label={t(label)}
      accessibilityHint={
        part.tool === "browser_evaluate"
          ? `${t("browserScopeHelp")}${key === "tab" ? ` ${t("browserTabHelp")}` : key === "turn" ? ` ${t("browserTurnHelp")}` : ""}`
          : undefined
      }
      busy={busy === key}
      disabled={Boolean(busy)}
      onPress={() => answer(key, value)}
    />
  );
  const tick = (option: string) =>
    setPicked((current) => (current.includes(option) ? current.filter((one) => one !== option) : [...current, option]));
  return (
    <View style={s.card}>
      <View style={s.top}>
        <Tag tone={part.kind === "confirm" ? "violet" : "info"}>
          {t(action ? "inputActionTitle" : part.kind === "confirm" ? "inboxApproval" : "inboxQuestion")}
        </Tag>
        <Text style={s.state}>{t("waitsForYou")}</Text>
      </View>
      <Text style={s.prompt}>{part.tool === "browser_evaluate" ? t("browserTitle") : part.prompt}</Text>
      {part.folders?.length ? (
        <View style={s.folders}>
          {part.folders.map((folder) => (
            <Text key={folder} numberOfLines={1} ellipsizeMode="head" style={s.folder}>
              {folder}
            </Text>
          ))}
        </View>
      ) : null}
      <Detail part={part} />
      {scopes && !part.folders ? (
        part.tool === "browser_evaluate" ? (
          <BrowserHelp />
        ) : (
          <Text style={s.help}>{t("scopeHelp")}</Text>
        )
      ) : null}
      {computerReview ? <Text style={s.help}>{t("artifactReviewOnComputer")}</Text> : null}
      {part.kind === "confirm" ? (
        <View style={s.actions}>
          {computerReview ? (
            button("deny", "deny", { decision: "deny" })
          ) : part.folders ? (
            <>
              {button("approve", "inputFolderOnce", { decision: "approve" }, true)}
              {scopes?.includes("project")
                ? button("project", many ? "inputFolderKeepMany" : "inputFolderKeep", {
                    decision: "approve",
                    scope: "project",
                  })
                : null}
              {scopes?.includes("always")
                ? button("always", many ? "inputFolderAlwaysMany" : "inputFolderAlways", {
                    decision: "approve",
                    scope: "always",
                  })
                : null}
              {button("deny", "inputFolderDeny", { decision: "deny" })}
            </>
          ) : (
            <>
              {/* A permission (the computer) has no "only this time": it is this chat or for good. */}
              {!scopes || scopes.includes("once")
                ? button(
                    "approve",
                    action ? "inputAccept" : scopes ? "approveOnce" : "approve",
                    { decision: "approve" },
                    true,
                  )
                : null}
              {(["tab", "turn"] as const)
                .filter((scope) => scopes?.includes(scope))
                .map((scope) =>
                  button(scope, scope === "tab" ? "approveTab" : "approveTurn", { decision: "approve", scope }),
                )}
              {scopes?.includes("session")
                ? button("session", "approveSession", { decision: "approve", scope: "session" })
                : null}
              {scopes?.includes("always")
                ? button("always", "approveAlways", { decision: "approve", scope: "always" })
                : null}
              {button("deny", "deny", { decision: "deny" })}
            </>
          )}
        </View>
      ) : (
        <>
          {part.options?.length ? (
            <View style={s.actions}>
              {part.options.map((option) =>
                part.multi ? (
                  <Pressable
                    key={option}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: picked.includes(option) }}
                    disabled={Boolean(busy)}
                    onPress={() => tick(option)}
                    style={[s.option, picked.includes(option) && s.optionOn]}
                  >
                    {picked.includes(option) ? <Icon name="Check" size={13} color={theme.accentFg} /> : null}
                    <Text style={[s.optionText, picked.includes(option) && { color: theme.accentFg }]}>{option}</Text>
                  </Pressable>
                ) : (
                  <Button
                    key={option}
                    size="md"
                    variant="secondary"
                    label={option}
                    busy={busy === option}
                    disabled={Boolean(busy)}
                    onPress={() => answer(option, { text: option })}
                  />
                ),
              )}
            </View>
          ) : null}
          <View style={s.actions}>
            {part.multi && part.options?.length ? (
              <Button
                size="md"
                label={t("send")}
                busy={busy === "picked"}
                disabled={Boolean(busy) || !picked.length}
                onPress={() =>
                  answer("picked", { text: (part.options ?? []).filter((one) => picked.includes(one)).join(", ") })
                }
              />
            ) : null}
            <Button
              size="md"
              variant="secondary"
              label={t("inputSkip")}
              busy={busy === "skip"}
              disabled={Boolean(busy)}
              onPress={() => answer("skip", { text: t("inputSkipped") })}
            />
          </View>
          {part.tool !== "browser_sign_in" && (
            <View ref={replyRow} collapsable={false} style={s.reply} onLayout={visibility?.reveal}>
              <TextInput
                value={reply}
                onFocus={() => visibility?.focus(replyRow.current)}
                onBlur={() => visibility?.blur(replyRow.current)}
                onChangeText={setReply}
                placeholder={t("yourAnswer")}
                placeholderTextColor={theme.fgSubtle}
                multiline
                style={s.replyInput}
              />
              <Button
                size="md"
                label={t("send")}
                busy={busy === "text"}
                disabled={Boolean(busy) || !reply.trim()}
                onPress={() => answer("text", { text: reply.trim() })}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles((theme) => ({
  card: {
    alignSelf: "stretch",
    padding: 14,
    gap: 10,
    borderRadius: theme.radiusLg,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  state: { color: theme.fgSubtle, fontSize: 12, flexShrink: 1 },
  prompt: { color: theme.fg, fontSize: 15, fontWeight: "500", lineHeight: 21 },
  folders: { gap: 4 },
  folder: {
    color: theme.fg,
    fontSize: 12,
    fontFamily: theme.mono,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: theme.fill,
  },
  code: { color: theme.fgMuted, fontSize: 12, fontFamily: theme.mono },
  deletion: { gap: 6 },
  gone: { flexDirection: "row", gap: 8 },
  bullet: { color: theme.fgMuted, fontSize: 14, lineHeight: 20 },
  goneText: { flex: 1, color: theme.fg, fontSize: 14, lineHeight: 20 },
  reason: { color: theme.fgMuted, fontSize: 13, lineHeight: 18 },
  toggle: { alignSelf: "flex-start" },
  command: {
    color: theme.fgMuted,
    fontSize: 12,
    fontFamily: theme.mono,
    padding: 8,
    borderRadius: 8,
    backgroundColor: theme.fill,
  },
  help: { color: theme.fgMuted, fontSize: 12, lineHeight: 16 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.border,
  },
  optionOn: { backgroundColor: theme.accent, borderColor: theme.accent },
  optionText: { color: theme.fg, fontSize: 13 },
  reply: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  replyInput: {
    flex: 1,
    minHeight: 36,
    maxHeight: 120,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: theme.fill,
    color: theme.fg,
    fontSize: 14,
  },
  change: { borderWidth: 1, borderColor: theme.border, borderRadius: 10, overflow: "hidden" },
  file: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 8 },
  path: { flex: 1, color: theme.fg, fontSize: 12, fontFamily: theme.mono },
  stat: { fontSize: 11, fontFamily: theme.mono },
  diff: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: theme.fill },
  diffLine: { color: theme.fgMuted, fontSize: 11, lineHeight: 16, fontFamily: theme.mono },
  settledBody: { gap: 4 },
}));
