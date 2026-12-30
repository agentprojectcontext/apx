import "../../styles/chat-cards.css";
import type { Message, MessageReaction } from "@apx/protocol";
import { Button } from "@apx/ui";
import { useState } from "react";
import { client } from "../../data/client.ts";
import { notify } from "../../data/notices.ts";
import { useT } from "../../i18n/index.ts";

export default function ReactionGuide({
  message,
  guide,
}: {
  message: Message;
  guide: NonNullable<MessageReaction["guide"]>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const choose = async (explain: boolean) => {
    setBusy(true);
    try {
      await client.call("threads.reaction_guide", { thread: message.thread_id, message: message.id, explain });
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="inputcard" role="status">
      <strong className="inputcard__title">{guide.name}</strong>
      {guide.explained ? (
        <>
          <p className="inputcard__prompt">{t("msg.reactionThumbs")}</p>
          <p className="inputcard__prompt">{t("msg.reactionOther")}</p>
        </>
      ) : (
        <>
          <p className="inputcard__prompt">{t("msg.reactionIntro")}</p>
          <div className="inputcard__options">
            <Button size="sm" disabled={busy} onClick={() => void choose(true)}>
              {t("msg.reactionYes")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void choose(false)}>
              {t("msg.reactionNo")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
