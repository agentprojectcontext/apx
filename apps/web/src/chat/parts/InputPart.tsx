import "../../styles/chat-cards.css";
import "../../styles/panel-parts.css";
import "../../styles/screens.css";
import type { ApprovalScope, DeletionCard, FileChange, Part } from "@apx/protocol";
import { ActionGroup, Button, IconButton, Icons, MarkdownView, Tooltip } from "@apx/ui";
import { Fragment, Suspense, useId, useState } from "react";
import { ApprovalText } from "../../common/ApprovalText.tsx";
import { useMarkdownLabels } from "../../common/useMarkdownLabels.ts";
import { respond } from "../../data/actions.ts";
import { refreshQuestions } from "../../data/pendingQuestions.ts";
import { type MessageKey, useT } from "../../i18n/index.ts";
import { EnterTabCard, PublicCopyInput, SignInCard } from "../../lazy.ts";
import { DiffView } from "../../panel/DiffView.tsx";
import { useDictation } from "../composer/useDictation.ts";
import { BrowserHelp, BrowserReview } from "./BrowserReview.tsx";
import { cardLine, SAYS_ITSELF, siteHost } from "./input-words.ts";

const DONE: Record<Exclude<Extract<Part, { type: "input" }>["state"], "pending">, MessageKey> = {
  approved: "input.approved",
  denied: "input.denied",
  answered: "input.answered",
  expired: "input.expired",
  withdrawn: "input.withdrawn",
};

type InputPartData = Extract<Part, { type: "input" }>;

/** A confirmation with no tool and no folders: the agent proposes an action and the owner accepts it or not. */
const isAction = (part: InputPartData) => part.kind === "confirm" && !part.tool && !part.folders;

const DONE_ICON = {
  approved: Icons.Check,
  answered: Icons.Check,
  denied: Icons.X,
  expired: Icons.Clock,
  withdrawn: Icons.RotateCcw,
} as const;

/** An agent waiting for the owner: approve or decline an action, or answer a question. Once settled, one line. */
type CardProps = { part: InputPartData; quick?: () => void; thread?: string };
export function InputPart({ part, ...props }: CardProps) {
  return (
    <ApprovalText preserve>
      <InputBody part={part} {...props} />
    </ApprovalText>
  );
}

function InputBody({ part, ...props }: CardProps) {
  const { state } = part;
  if (state !== "pending") return <SettledInput part={part} state={state} />;
  if (part.login)
    return (
      <Suspense fallback={null}>
        <SignInCard part={{ ...part, login: part.login }} />
      </Suspense>
    );
  if (part.tab)
    return (
      <Suspense fallback={null}>
        <EnterTabCard part={{ ...part, tab: part.tab }} />
      </Suspense>
    );
  return part.artifact_draft ? (
    <Suspense fallback={null}>
      <PublicCopyInput part={part} />
    </Suspense>
  ) : (
    <PendingInput part={part} {...props} />
  );
}

/** What was asked and how it ended, in the actions' design: a line that opens to show what it was. */
function SettledInput({ part, state }: { part: InputPartData; state: Exclude<InputPartData["state"], "pending"> }) {
  const t = useT();
  const Icon = DONE_ICON[state];
  const action = isAction(part);
  const what =
    part.tool === "browser_evaluate"
      ? t("input.browserTitle")
      : part.login
        ? t("input.askedSignIn", { site: siteHost(part.login.origin) })
        : part.tab
          ? t("input.askedTab")
          : part.folders
            ? t("input.askedFolder")
            : action
              ? t("input.askedAction")
              : part.kind === "confirm" && part.tool && SAYS_ITSELF.has(part.tool) && part.detail
                ? t("input.askedOk", { what: cardLine(part.detail) })
                : part.kind === "confirm"
                  ? t("input.asked", { tool: part.tool ?? t("input.anAction") })
                  : t("input.askedQuestion");
  return (
    <ActionGroup
      className={`turn__tools inputline is-${state}`}
      icon={part.kind === "confirm" ? <Icons.Hand size={14} /> : <Icons.MessageCircle size={14} />}
      title={
        <>
          {what}
          <span className={`inputline__state is-${state}`}>
            <Icon size={12} />
            {t(action && state === "approved" ? "input.accepted" : DONE[state])}
            {part.approval_scope === "tab" && ` · ${t("input.tabScope")}`}
            {part.approval_scope === "turn" && ` · ${t("input.turnScope")}`}
            {part.approval_scope === "session" && ` · ${t("input.sessionScope")}`}
            {part.approval_scope === "always" && ` · ${t("input.agentScope")}`}
            {part.approval_scope === "project" && ` · ${t("input.projectScope")}`}
            {part.answer && part.kind === "question" ? `: “${part.answer}”` : ""}
          </span>
        </>
      }
    >
      <div className="inputline__body apx-tree">
        {(!part.detail || !SAYS_ITSELF.has(part.tool ?? "")) && <Prompt part={part} />}
        <Detail part={part} />
        {part.answer && part.kind === "confirm" && <p className="inputcard__answer">“{part.answer}”</p>}
      </div>
    </ActionGroup>
  );
}

/** What the agent asks, as Markdown; a folder card shows the folders it names as code, after the words before them. */
function Prompt({ part }: { part: InputPartData }) {
  const mdLabels = useMarkdownLabels();
  const t = useT();
  if (part.tool === "browser_evaluate") return <p className="inputcard__prompt">{t("input.browserTitle")}</p>;
  const folders = part.folders ?? [];
  const at = folders[0] ? part.prompt.indexOf(folders[0]) : -1;
  if (at < 0) return <MarkdownView source={part.prompt} size="sm" className="inputcard__prompt" labels={mdLabels} />;
  return (
    <p className="inputcard__prompt">
      {part.prompt.slice(0, at)}
      {folders.map((f, i) => (
        <Fragment key={f}>
          {i ? ", " : ""}
          <code className="inputcard__folder">{f}</code>
        </Fragment>
      ))}
    </p>
  );
}

/** What the call would do: the file's patch when the core could make one, else its arguments. */
function Detail({ part }: { part: InputPartData }) {
  const t = useT();
  if (part.deletion) return <Deletion deletion={part.deletion} />;
  if (part.change) return <ProposedChange change={part.change} />;
  if (part.tool === "browser_evaluate" && part.browser)
    return <BrowserReview review={part.browser} source={part.detail ?? ""} />;
  if (!part.detail) return null;
  if (SAYS_ITSELF.has(part.tool ?? "")) return <div className="inputcard__description">{part.detail}</div>;
  return part.tool === "browser_evaluate" ? (
    <textarea className="inputcard__detail" aria-label={t("input.callDetail")} rows={12} readOnly value={part.detail} />
  ) : (
    <code className="inputcard__detail">{part.detail}</code>
  );
}

/** A deletion card: what goes as a list, the agent's reason as it said it, and the command folded away. */
function Deletion({ deletion }: { deletion: DeletionCard }) {
  const t = useT();
  return (
    <div className="inputcard__deletion">
      <ul className="inputcard__gone">
        {deletion.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {deletion.reason && <p className="inputcard__reason">{t("input.deletionWhy", { reason: deletion.reason })}</p>}
      <ActionGroup className="inputcard__command" icon={<Icons.Terminal size={14} />} title={t("input.seeCommand")}>
        <code className="inputcard__detail">{deletion.command}</code>
      </ActionGroup>
    </div>
  );
}

function ProposedChange({ change }: { change: FileChange }) {
  const t = useT();
  return (
    <div className="inputcard__change">
      <div className="inputcard__file">
        <Icons.FileText size={14} />
        <Tooltip content={change.path}>
          <span className="inputcard__path">{change.path}</span>
        </Tooltip>
        {change.status === "A" && <span className="wchanges__badge">{t("changes.new")}</span>}
        {change.added != null && <span className="wchanges__add">+{change.added}</span>}
        {change.removed != null && <span className="wchanges__del">−{change.removed}</span>}
      </div>
      <DiffView text={change.diff ?? ""} truncated={change.truncated ?? false} />
    </div>
  );
}

function PendingInput({ part, quick, thread }: CardProps) {
  const t = useT();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const action = isAction(part);
  const helpId = useId();
  const browserHelp = part.tool === "browser_evaluate" ? helpId : undefined;
  const tick = (o: string) => setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]));
  const send = async (a: { decision?: "approve" | "deny"; text?: string; scope?: ApprovalScope }) => {
    if (busy) return;
    setBusy(true);
    await respond(part.input_id, a);
    if (quick) await refreshQuestions();
    setBusy(false);
  };
  return (
    <div className={`inputcard is-pending${part.change ? " has-change" : ""}`} role="alert">
      <div className="inputcard__head">
        {quick ? (
          <Prompt part={part} />
        ) : (
          <>
            {part.kind === "confirm" ? <Icons.Hand size={16} /> : <Icons.MessageCircle size={16} />}
            <span className="inputcard__title">
              {t(action ? "input.actionTitle" : part.kind === "confirm" ? "input.confirmTitle" : "input.questionTitle")}
            </span>
          </>
        )}
        {part.kind === "question" && part.tool !== "browser_sign_in" && (
          <Button
            className="inputcard__skip"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => send({ text: t("input.skipped") })}
          >
            {t("input.skip")}
          </Button>
        )}
        {quick && <IconButton label={t("map.go")} size="sm" icon={<Icons.ArrowRight size={14} />} onClick={quick} />}
      </div>
      {!quick && <Prompt part={part} />}
      <Detail part={part} />
      {part.approval_scopes &&
        !part.folders &&
        (part.tool === "browser_evaluate" ? (
          <BrowserHelp id={helpId} />
        ) : (
          <p className="resd__note">{t("input.scopeHelp")}</p>
        ))}
      {part.kind === "confirm" && part.folders && (
        <div className="inputcard__actions">
          <Button size="sm" aria-describedby={browserHelp} loading={busy} onClick={() => send({ decision: "approve" })}>
            {t("input.folderOnce")}
          </Button>
          {part.approval_scopes?.includes("project") && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => send({ decision: "approve", scope: "project" })}
            >
              {t(part.folders.length > 1 ? "input.folderKeepMany" : "input.folderKeep")}
            </Button>
          )}
          {part.approval_scopes?.includes("always") && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => send({ decision: "approve", scope: "always" })}
            >
              {t(part.folders.length > 1 ? "input.folderAlwaysMany" : "input.folderAlways")}
            </Button>
          )}
          <Button
            size="sm"
            aria-describedby={browserHelp}
            variant="secondary"
            disabled={busy}
            onClick={() => send({ decision: "deny" })}
          >
            {t("input.folderDeny")}
          </Button>
        </div>
      )}
      {part.kind === "confirm" && !part.folders && (
        <div className="inputcard__actions">
          {/* A permission (the computer) has no "only this time": it is this chat or for good. */}
          {(!part.approval_scopes || part.approval_scopes.includes("once")) && (
            <Button
              size="sm"
              aria-describedby={browserHelp}
              loading={busy}
              onClick={() => send({ decision: "approve" })}
            >
              {t(action ? "input.accept" : part.approval_scopes ? "input.approveOnce" : "input.approve")}
            </Button>
          )}
          {(["tab", "turn"] as const)
            .filter((scope) => part.approval_scopes?.includes(scope))
            .map((scope) => (
              <Button
                key={scope}
                aria-describedby={browserHelp}
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => send({ decision: "approve", scope })}
              >
                {t(scope === "tab" ? "input.approveTab" : "input.approveTurn")}
              </Button>
            ))}
          {part.approval_scopes?.includes("session") && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => send({ decision: "approve", scope: "session" })}
            >
              {t("input.approveSession")}
            </Button>
          )}
          {part.approval_scopes?.includes("always") && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => send({ decision: "approve", scope: "always" })}
            >
              {t("input.approveAlways")}
            </Button>
          )}
          <Button
            size="sm"
            aria-describedby={browserHelp}
            variant="secondary"
            disabled={busy}
            onClick={() => send({ decision: "deny" })}
          >
            {t("input.deny")}
          </Button>
        </div>
      )}
      {part.kind === "question" && (
        <form
          className="inputcard__reply"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void send({ text: text.trim() });
          }}
        >
          {part.options?.length ? (
            <div className="inputcard__options">
              {part.options.map((o) =>
                part.multi ? (
                  <Button
                    key={o}
                    size="sm"
                    variant={picked.includes(o) ? "primary" : "secondary"}
                    aria-pressed={picked.includes(o)}
                    disabled={busy}
                    onClick={() => tick(o)}
                  >
                    {picked.includes(o) ? <Icons.Check size={12} /> : null}
                    {o}
                  </Button>
                ) : (
                  <Button key={o} size="sm" variant="secondary" disabled={busy} onClick={() => send({ text: o })}>
                    {o}
                  </Button>
                ),
              )}
            </div>
          ) : null}
          {part.multi && part.options?.length ? (
            <div className="inputcard__actions">
              <Button
                size="sm"
                loading={busy}
                disabled={!picked.length}
                onClick={() => send({ text: part.options?.filter((o) => picked.includes(o)).join(", ") })}
              >
                {t("input.send")}
              </Button>
            </div>
          ) : null}
          {part.tool !== "browser_sign_in" && (
            <div className={quick ? "question-pop__reply" : undefined}>
              <input
                className="inputcard__input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t("input.answerPlaceholder")}
                aria-label={t("input.answerPlaceholder")}
                disabled={busy}
              />
              {quick && (
                <>
                  <ReplyVoice
                    thread={thread}
                    append={(value) => setText((old) => [old, value].filter(Boolean).join(" "))}
                  />
                  <Button type="submit" size="sm" disabled={!text.trim() || busy} aria-label={t("input.send")}>
                    <Icons.ArrowUp size={14} />
                  </Button>
                </>
              )}
            </div>
          )}
        </form>
      )}
    </div>
  );
}

function ReplyVoice({ thread, append }: { thread: string | undefined; append: (value: string) => void }) {
  const t = useT();
  const [missing, setMissing] = useState(false);
  const { state, toggle } = useDictation(
    thread,
    (value, final = true) => {
      if (final) append(value);
    },
    () => setMissing(true),
  );
  if (state === "unsupported") return null;
  const recording = state === "recording";
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={state !== "idle" && !recording}
        aria-label={t(recording ? "composer.dictateStop" : "composer.dictate")}
        onClick={toggle}
      >
        {recording ? <Icons.Square size={14} /> : <Icons.Mic size={14} />}
      </Button>
      {missing && <span role="alert">{t("map.retry")}</span>}
    </>
  );
}
