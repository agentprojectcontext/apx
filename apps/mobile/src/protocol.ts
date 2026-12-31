// The native adapter supplies secure randomness; the shared client still owns every protocol call.
import { randomUUID } from "expo-crypto";
import { type ClientOptions, ApxClient as ProtocolClient } from "../../../packages/protocol/src/client.ts";
import type { Params, Result } from "../../../packages/protocol/src/index.ts";
import { downloadMedia } from "../../../packages/protocol/src/media-download.ts";
import { draftKeys as sharedDraftKeys } from "../../../packages/protocol/src/request-key.ts";

export {
  ApxError,
  type ApxSocket,
  answerLost,
  DOCUMENT_MAX_BYTES,
  QUIET_HOURS,
  UPLOAD_LIMITS,
} from "../../../packages/protocol/src/client.ts";
export { commentTree, receivedComment } from "../../../packages/protocol/src/comment-block.ts";
export {
  composeUrl,
  draftKey,
  EMAIL_LANG,
  type EmailBlock,
  emailText,
  isDraft,
  MAIL_APPS,
  type MailApp,
  parseEmailBlock,
  receivedMail,
} from "../../../packages/protocol/src/email-block.ts";
export { folderFile } from "../../../packages/protocol/src/folder-file.ts";
export {
  atName,
  BASE_PROJECT_ID,
  baseFace,
  displayHatNotice,
  hatName,
  hatsOf,
  letUseHat,
  offeredHat,
  offersHats,
  offerText,
  runBlob,
} from "../../../packages/protocol/src/hat-place.ts";
export { type HatsState, hatsStep } from "../../../packages/protocol/src/hats-step.ts";
export type {
  CoreEvent,
  HatsPreview,
  HatsSwitch,
  LiveInput,
  Message,
  NoticePrefs,
  Params,
  RoutineRun,
  Run,
  Schedule,
  SharedFile,
  SharedKind,
  Surface,
  TaskEvent,
  TaskStage,
  TaskWaiting,
  Thread,
} from "../../../packages/protocol/src/index.ts";
export { MAP_CREDIT, mapFrame } from "../../../packages/protocol/src/inline-map.ts";
export {
  INLINE_LANGS,
  type InlineNode,
  type InlineView,
  isMediaId,
  parseInlineBlock,
} from "../../../packages/protocol/src/inline-ui.ts";
export type { MailRoute, SentDraft } from "../../../packages/protocol/src/mail-methods.ts";
export { isInMessageQueue } from "../../../packages/protocol/src/message-queue.ts";
export { type NoticeTarget, noticeTarget } from "../../../packages/protocol/src/notice-target.ts";
export { noticeChannelChoice, noticeText } from "../../../packages/protocol/src/notices.ts";
export { isOwnPage } from "../../../packages/protocol/src/own-page.ts";
export { canReact, reactionOrder } from "../../../packages/protocol/src/owner-reactions.ts";
export { isRestartNotice, supersededRestarts } from "../../../packages/protocol/src/restart-notice.ts";
export { type PlanStep, planSteps } from "../../../packages/protocol/src/task-plan.ts";
export { restOf, type TaskRest } from "../../../packages/protocol/src/task-talk.ts";
export { answersAlone, failedAnswer, withOthers } from "../../../packages/protocol/src/unanswered.ts";

/** The owner's answer to a pending input: a decision (with how long it lasts) or a text. */
export type { Result };
export type Answer = Omit<Params<"runs.respond">, "input">;

export class ApxClient extends ProtocolClient {
  constructor(options: ClientOptions) {
    super({ ...options, requestKey: randomUUID });
  }

  downloadMedia(
    id: string,
    write: Parameters<typeof downloadMedia>[2],
    variant?: Parameters<typeof downloadMedia>[3],
  ): ReturnType<typeof downloadMedia> {
    return downloadMedia(this, id, write, variant);
  }
}

/**
 * The key each draft is sent with, kept for a draft a failed send gave back (see request-key.ts). One for every chat
 * screen: a new chat's first send that failed is sent again from the screen of the chat it made.
 */
const sendKeys = sharedDraftKeys(randomUUID);
export const draftKeys = () => sendKeys;
