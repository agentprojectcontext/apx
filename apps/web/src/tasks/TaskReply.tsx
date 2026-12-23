import type { Task } from "@apx/protocol";
import { IconButton, Icons, Textarea } from "@apx/ui";
import { useState } from "react";
import { send } from "../data/actions.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";

/** The owner writes about the task to their super-agent: it goes to Home, where the answer comes. */
export function TaskReply({ task }: { task: Task }) {
  const t = useT();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const name = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary")?.name ?? "APX");
  const submit = async () => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    try {
      await send("home", said, { aboutTask: task.id });
      setText("");
      go.thread("home");
    } catch {
      // Sending already said why; the words stay in the box.
    } finally {
      setBusy(false);
    }
  };
  const label = t("taskPanel.reply", { name });
  return (
    <div className="taskreply">
      <Textarea
        aria-label={label}
        placeholder={label}
        rows={1}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void submit();
        }}
      />
      <IconButton
        size="sm"
        variant="primary"
        shape="circle"
        label={t("taskPanel.send")}
        icon={<Icons.ArrowUp size={14} />}
        disabled={!text.trim() || busy}
        onClick={() => void submit()}
      />
    </div>
  );
}
