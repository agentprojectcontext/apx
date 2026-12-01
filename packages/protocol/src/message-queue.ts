import type { MessageWaiting } from "./domain-messages.ts";

/** The message still lives in the composer queue, rather than in the transcript. */
export const isInMessageQueue = (message: { waiting?: MessageWaiting | undefined }): boolean =>
  message.waiting?.until === "turn" && message.waiting.place !== "chat";
