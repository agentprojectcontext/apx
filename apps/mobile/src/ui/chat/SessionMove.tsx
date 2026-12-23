import { useState } from "react";
import { Pressable, Text } from "react-native";
import { type PromoteRefusal, promoteSession } from "../../hooks/promoteSession";
import type { Thread } from "../../hooks/useWorkspace";
import { type Key, t } from "../../i18n";
import { type ApxClient, hatName } from "../../protocol";
import { Button } from "../kit";
import { makeStyles } from "../theme";

/** The line each refusal shows. */
const REFUSED: Record<PromoteRefusal, Key> = {
  not_delegated: "sessionPromoteNotDelegated",
  record: "sessionPromoteRecord",
  outside: "sessionPromoteOutside",
  busy: "sessionPromoteBusy",
  agent_inactive: "sessionPromoteAgentInactive",
  project_moving: "sessionPromoteProjectMoving",
  other: "sessionPromoteFailed",
};

/**
 * Where a delegated session stands for the owner, in its read-only banner (DECISIONS.md#d-322): "Make it my session",
 * or, once made theirs, the way to where it goes on. A chat kept to read goes on in a new one the same way. Nothing for
 * any other chat.
 */
export function SessionMove({
  thread,
  client,
  onMade,
  openThread,
  goesOnWith,
}: {
  thread: Pick<Thread, "id" | "parent_id" | "moved_to" | "former">;
  client: ApxClient | undefined;
  /** Opens the owner's new session in this one's place. */
  onMade: (made: Thread) => void;
  openThread?: ((id: string) => void) | undefined;
  /** Who a chat kept to read goes on with: its project's one agent. */
  goesOnWith?: string | undefined;
}) {
  const s = useStyles();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<PromoteRefusal>();
  const moved = thread.moved_to;
  if (moved)
    return openThread ? (
      <SessionLink label={t(thread.former ? "formerMoved" : "sessionMovedTo")} onPress={() => openThread(moved)} />
    ) : null;
  if (thread.former ? !goesOnWith : !thread.parent_id) return null;
  const promote = async () => {
    if (!client) return;
    setBusy(true);
    setRefusal(undefined);
    const r = await promoteSession(client, thread.id);
    setBusy(false);
    if (r.ok) onMade(r.thread);
    else setRefusal(r.reason);
  };
  return (
    <>
      {refusal ? (
        <Text accessibilityRole="alert" style={s.refusal}>
          {t(thread.former && refusal === "other" ? "formerFailed" : REFUSED[refusal])}
        </Text>
      ) : null}
      <Button
        size="sm"
        variant={thread.former ? "primary" : "secondary"}
        label={thread.former ? t("formerGoOn", { name: goesOnWith ?? "" }) : t("sessionPromote")}
        busy={busy}
        disabled={!client}
        onPress={() => void promote()}
      />
    </>
  );
}

/** What a chat kept to read was: who answered there is a hat now. */
export function formerLine(were: readonly { name: string; hat_name?: string | undefined }[]): string {
  const [was] = were;
  if (!was || were.length > 1) return t("formerChatMany");
  const hat = hatName(was);
  return hat === was.name ? t("formerChatHat", { name: was.name }) : t("formerChat", { name: was.name, hat });
}

/** The way back to the session or the earlier chat this one comes from, in its header. */
export function CameFrom({
  from,
  label = t("sessionCameFrom"),
  openThread,
}: {
  from: string;
  label?: string;
  openThread?: ((id: string) => void) | undefined;
}) {
  return openThread ? <SessionLink label={label} onPress={() => openThread(from)} small /> : null;
}

function SessionLink({ label, onPress, small = false }: { label: string; onPress: () => void; small?: boolean }) {
  const s = useStyles();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={label} hitSlop={8} onPress={onPress}>
      <Text numberOfLines={1} style={[s.link, small && s.small]}>
        {label}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((theme) => ({
  link: { color: theme.info, fontSize: 13 },
  small: { fontSize: 11 },
  refusal: { color: theme.danger, fontSize: 12, textAlign: "center" },
}));
