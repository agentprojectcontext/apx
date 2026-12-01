import type { DragEvent } from "react";
import { preloadSplitChats } from "../lazy.ts";
import { CHAT_DRAG_TYPE, splitChats } from "../shell/splitChats.ts";

export function chatDrag(id: string) {
  return {
    draggable: true,
    "data-chat-drag": id,
    onDragStart(event: DragEvent<HTMLElement>) {
      if ((event.target as HTMLElement).closest(".threadrow__more, .rowfold, a, input")) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.setData(CHAT_DRAG_TYPE, id);
      event.dataTransfer.effectAllowed = "copy";
      splitChats.set({ dragging: id, replaceTarget: undefined });
      preloadSplitChats();
    },
    onDragEnd: () => splitChats.set({ dragging: undefined, replaceTarget: undefined }),
  };
}
