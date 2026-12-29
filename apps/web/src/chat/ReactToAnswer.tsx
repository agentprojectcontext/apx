import type { Message, Thread } from "@apx/protocol";
import { IconButton, Icons, Popover } from "@apx/ui";
import { type MouseEvent, Suspense, useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { ReactionChoices } from "../lazy.ts";

/** Every text bubble in a turn shares the same reaction and the same picker. */
export function useAnswerReactions(thread: Thread, message: Message, enabled: boolean) {
  const t = useT();
  const [anchor, setAnchor] = useState<
    "button" | HTMLElement | { getBoundingClientRect: () => DOMRect; selection: string; plain: string } | null
  >(null);
  const menu = anchor && typeof anchor === "object" && "selection" in anchor ? anchor : undefined;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!anchor) return;
    const close = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(".reaction-choices")) return;
      setAnchor(null);
    };
    // A button stays anchored through layout changes (e.g. the first-reaction guide); a pointer doesn't.
    const event = anchor === "button" || anchor instanceof HTMLElement ? "wheel" : "scroll";
    window.addEventListener(event, close, true);
    window.addEventListener("touchmove", close, true);
    // A second context click (including on another message or image) replaces this picker.
    window.addEventListener("contextmenu", close, true);
    return () => {
      window.removeEventListener("contextmenu", close, true);
      window.removeEventListener(event, close, true);
      window.removeEventListener("touchmove", close, true);
    };
  }, [anchor]);
  const context = (event: MouseEvent) => {
    const target = event.target;
    if (
      busy ||
      event.defaultPrevented ||
      event.shiftKey ||
      !(target instanceof Element) ||
      !target.closest(".apx-msg__bubble .apx-md") ||
      target.closest(
        'a, button, input, textarea, select, [contenteditable], [role="button"], pre, code, img, video, audio',
      ) ||
      !event.currentTarget.contains(target)
    )
      return;
    event.preventDefault();
    const range = window.getSelection();
    const body = target.closest(".apx-md");
    const selected =
      range && body?.contains(range.anchorNode) && body.contains(range.focusNode) ? range.toString() : "";
    const rect = new DOMRect(event.clientX, event.clientY - 8, 0, 16);
    const plain = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".apx-msg__bubble > .apx-md"), (el) =>
      el.innerText.trim(),
    )
      .filter(Boolean)
      .join("\n\n");
    setAnchor({ getBoundingClientRect: () => rect, selection: selected, plain: plain || body?.textContent || "" });
  };
  const button = enabled && (
    <Popover
      open={!!anchor}
      onOpenChange={(open) => setAnchor(open ? "button" : null)}
      anchor={anchor && anchor !== "button" ? anchor : undefined}
      side={anchor === "button" ? "bottom" : "top"}
      align="center"
      label={t("msg.react")}
      className="reaction-choices"
      trigger={
        <IconButton
          size="sm"
          active={message.reactions?.some((r) => r.by === "owner") ?? false}
          disabled={busy}
          label={t("msg.react")}
          icon={<Icons.Smile />}
        />
      }
    >
      <Suspense fallback={null}>
        <ReactionChoices
          context={menu}
          thread={thread}
          message={message}
          close={() => setAnchor(null)}
          setBusy={setBusy}
        />
      </Suspense>
    </Popover>
  );
  const mine = message.reactions?.find((r) => r.by === "owner");
  const show = (e: MouseEvent<HTMLButtonElement>) => setAnchor(e.currentTarget);
  const quick = enabled && (
    <IconButton
      className="answer-quick"
      size="sm"
      label={t("msg.quickReact")}
      icon={<Icons.Smile />}
      disabled={busy}
      onClick={show}
      aria-haspopup="dialog"
    />
  );
  const owner = enabled && mine && (
    <IconButton
      key="owner"
      className="answer-vote"
      size="sm"
      label={`${t("msg.reactionOwner")}: ${mine.emoji}`}
      tooltip={t("msg.editReaction")}
      icon={<span aria-hidden="true">{mine.emoji}</span>}
      disabled={busy}
      onClick={show}
      aria-haspopup="dialog"
    />
  );
  return { button, quick, owner, onContextMenu: enabled ? context : undefined };
}
