import type { Task } from "@apx/protocol";
import { draftKeys } from "@apx/protocol/client";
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
  // Sending again what a failed send left in the box reuses its key: a message the core did save is not saved twice.
  const [keys] = useState(draftKeys);
  const name = useData((s) => Object.values(s.agents).find((a) => a.kind === "secretary")?.name ?? "APX");
  const submit = async () => {
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    const draft = `${task.id}\u0000${said}`;
    const key = keys.take(draft);
    try {
      await send("home", said, { aboutTask: task.id, key });
      setText("");
      go.thread("home");
    } catch {
      // Sending already said why; the words stay in the box.
      keys.giveBack(draft, key);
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
        onChange={(e) => {
          keys.edited();
          setText(e.currentTarget.value);
        }}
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
