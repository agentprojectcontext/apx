import type { Part } from "@apx/protocol";
import { plainNotice } from "@apx/protocol/notices";
import { isRestartNotice } from "@apx/protocol/restart-notice";
import { ActionGroup, Button, Icons } from "@apx/ui";
import { Suspense } from "react";
import { isKey, type MessageKey, usePack, useT } from "../../i18n/index.ts";
import { ComputerNotice, ContinuationNotice, DelegationActions, GoOn, HatMark } from "../../lazy.ts";
import { appPlace } from "../appLinks.ts";
import { QuietMark } from "../QuietMark.tsx";
import { ChipPart } from "./ChipPart.tsx";
import { isChip, isHatLine } from "./chips.ts";

type NoticeData = Extract<Part, { type: "notice" }>;

/** A routine that ran without calling the model: nothing new, said with the same badge as an agent's SKIP. */
const QUIET: Record<string, MessageKey> = {
  "routine.watch.quiet": "quiet.noModel",
  "routine.relay.quiet": "quiet.noModel",
  "routine.skipped": "quiet.preCommand",
};

/**
 * Something the system says about a turn (interrupted, another model took over, no answer). Never the agent's words.
 * An error shows in full. A note or a warning is one line in the actions' design: it folds only when it has more to
 * say (the error behind a model switch), otherwise the line is the whole notice.
 */
export function NoticePart({ part, parts }: { part: NoticeData; parts?: readonly Part[] }) {
  const t = useT();
  // What the system says is a pack of its own, loaded with the first notice a chat shows.
  if (!usePack("notices")) return null;
  // Something done on the side (a note saved, research updated): one small chip for the whole answer.
  if (parts && isChip(part)) return <ChipPart code={part.code} parts={parts} />;
  // The computer's notices say themselves with its own strings, loaded with them.
  if (part.code.startsWith("computer."))
    return (
      <Suspense fallback={null}>
        <ComputerNotice part={part} />
      </Suspense>
    );
  if (part.code === "continuation.receipt")
    return (
      <Suspense fallback={<span className="noticeline">{t("notice.continuation.loading")}</span>}>
        <ContinuationNotice part={part} />
      </Suspense>
    );
  const quiet = QUIET[part.code];
  if (quiet) return <QuietMark note={t(quiet)} />;
  // A `variant` picks one wording of the code (`notice.<code>.<variant>`).
  const key = `notice.${part.code}${part.vars?.variant ? `.${part.vars.variant}` : ""}`;
  // The core's English text carries details (e.g. the error); the translation is used when it is the plain case.
  const plain = isKey(key) && plainNotice(part);
  const text = plain ? t(key, part.vars) : part.text;
  // A `link` (apx:settings/…) is where the owner changes what the notice is about, labelled `notice.<code>.link`.
  const linkKey = `notice.${part.code}.link`;
  const linkLabel = isKey(linkKey) ? t(linkKey) : undefined;
  const open = typeof part.vars?.link === "string" && linkLabel ? appPlace(part.vars.link)?.open : undefined;
  if (isHatLine(part))
    return (
      <div className="noticeline is-hat" role="status">
        {part.vars?.shape && (
          <Suspense fallback={<span className="noticeline__hat" />}>
            <HatMark look={{ shape: String(part.vars.shape), color: String(part.vars.color) }} size={22} />
          </Suspense>
        )}
        <span className="noticeline__text">{text}</span>
      </div>
    );
  const thread = part.code.startsWith("breaker.") && typeof part.vars?.thread === "string" ? part.vars.thread : "";
  const resolved = part.vars?.resolved === "reset" || part.vars?.resolved === "release";
  // A delegated run that hit a limit: its session to open and, while APX keeps it going, to stop.
  const session =
    part.code === "delegation.limit" && typeof part.vars?.subthread === "string" ? part.vars.subthread : "";
  const link = (thread || open || session) && (
    <span className="noticeline__actions">
      {thread &&
        (resolved ? (
          <span className="noticeline__done">{t("notice.breaker.wentOn")}</span>
        ) : (
          <Suspense fallback={null}>
            <GoOn thread={thread} />
          </Suspense>
        ))}
      {session && (
        <Suspense fallback={null}>
          <DelegationActions key={session} session={session} />
        </Suspense>
      )}
      {open && (
        <Button size="sm" variant="ghost" className="noticeline__link" onClick={open}>
          {linkLabel}
        </Button>
      )}
    </span>
  );
  if (part.level === "error")
    return (
      <div className="notice notice--error" role="alert">
        {text}
        {/* Said in plain words, the technical reason is there to open, not on screen. */}
        {part.detail &&
          (plain ? (
            <details className="notice__more">
              <summary>{t("notice.details")}</summary>
              <pre className="notice__detail">{part.detail}</pre>
            </details>
          ) : (
            <pre className="notice__detail">{part.detail}</pre>
          ))}
      </div>
    );
  // A restart cutting a turn is a plain line of the system's (like a summarized chat), not a warning.
  const restart = isRestartNotice(part);
  const level = restart ? "info" : part.level;
  const Icon = restart
    ? Icons.RotateCcw
    : part.level === "warn"
      ? Icons.TriangleAlert
      : part.code === "thread.compacted"
        ? Icons.Archive
        : Icons.Info;
  const titleKey = `notice.${part.code}.title`;
  if (!isKey(titleKey) && !part.detail)
    return (
      <div className={`noticeline is-${level}`} role="status">
        <Icon size={14} />
        <span className="noticeline__text">{text}</span>
        {link}
      </div>
    );
  const to = part.vars?.to;
  return (
    <ActionGroup
      className={`turn__tools turn__notice is-${level}`}
      icon={<Icon size={14} />}
      title={
        <>
          {isKey(titleKey) ? t(titleKey) : t(part.level === "warn" ? "notice.warn" : "notice.info")}
          {to ? <span className="turn__notice-to">{to}</span> : null}
        </>
      }
    >
      <div className="turn__notice-body apx-tree">
        <p className="turn__notice-text">{text}</p>
        {part.detail && <pre className="notice__detail">{part.detail}</pre>}
        {link}
      </div>
    </ActionGroup>
  );
}
