import "../styles/call.css";
import type { CallFrame, CallVoice, VoiceLocale } from "@apx/protocol";
import { Button, IconButton, Icons, Meter, SegmentedControl, Select, Tooltip } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { AgentFace } from "../common/AgentFace.tsx";
import { calls, useCalls } from "../data/calls.ts";
import { client } from "../data/client.ts";
import { secretary } from "../data/identity.ts";
import { usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { type MessageKey, useT } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { type CallLine, openLine, openMic } from "./callLine.ts";
import { closeCall, loadCallStatus } from "./callStatus.ts";
import { saveLocale, saveVoice, startingVoice } from "./callVoice.ts";
import { useCardPlace } from "./cardPlace.ts";
import { nextPrep, type Prep, prepareShown } from "./prepareBar.ts";
import { ringback } from "./ringback.ts";

type Stage = "setup" | "calling" | "preparing" | "live" | "ended";
type Talk = Extract<CallFrame, { type: "state" }>["state"];

const END_REASON: Record<string, MessageKey> = {
  engine: "callCard.end.engine",
  network: "callCard.end.network",
  max_duration: "callCard.end.max_duration",
  speech: "callCard.end.speech",
  transcription: "callCard.end.transcription",
};

// Spanish first, the neutral accent before the Argentine one.
const LOCALES: readonly VoiceLocale[] = ["es", "es-AR", "en-US"];

/**
 * A call with an agent (the super-agent unless another was chosen), floating over its chat: the voice and accent to
 * use before it starts, then who and how it is going (listening, thinking, speaking), how long, what the owner is
 * saying now, and mute, sound and hang up.
 */
export function CallCard() {
  const t = useT();
  const called = useCalls((s) => s.card?.agent);
  const agent = useData((s) => (called ? s.agents[called] : secretary(s.agents)));
  const name = agent?.name ?? "";
  const thread = useCalls((s) => s.card?.thread);
  const saved = useData((s) => Boolean(thread && s.threads[thread]));
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!thread || !saved || opened.current === thread) return;
    opened.current = thread;
    go.inboxThread(thread);
  }, [thread, saved]);
  // Said by name: it calls at once, and closes once the voice hangs up.
  const mode = useCalls((s) => s.card?.mode);
  const quick = useRef(false);
  // This computer greeted the owner as it heard its name: no ring, the voice listens while it loads.
  const greetedUntil = useCalls((s) => s.card?.greetedUntil);
  const greeted = useRef<number | undefined>(undefined);
  const status = useCalls((s) => s.status);
  const lang = usePrefs((s) => s.language);
  // What the owner picked on this card; until then, the last pick on this device or the voice set in Settings.
  const [picked, setPicked] = useState<{ voice?: CallVoice; locale?: VoiceLocale }>({});
  const { voice, locale } = { ...startingVoice(status, lang), ...picked };
  const [stage, setStage] = useState<Stage>("setup");
  // Folded to its head (face, state, time, hang up) so it covers less; moved anywhere by its head.
  const [small, setSmall] = useState(false);
  const card = useRef<HTMLElement>(null);
  // Dragged by its head; a press on it opens the call's chat, wherever the owner went meanwhile.
  const placed = useCardPlace(card, thread && saved ? () => go.inboxThread(thread) : undefined);
  const [talk, setTalk] = useState<Talk>("listening");
  const [partial, setPartial] = useState("");
  const [muted, setMuted] = useState(false);
  const [sound, setSound] = useState(true);
  const [since, setSince] = useState<number>();
  const [now, setNow] = useState(() => Date.now());
  const [problem, setProblem] = useState<MessageKey>();
  // How far the voice got loading and how long it said was left, when it said so.
  const [prep, setPrep] = useState<Prep>();
  const line = useRef<CallLine | undefined>(undefined);
  // The owner hung up (or closed the card) while the call was still being placed.
  const hungUp = useRef(false);
  const starting = useRef<AbortController | undefined>(undefined);
  // Mute and sound as chosen, also while the call is still being placed.
  const chosen = useRef({ muted: false, sound: true });

  useEffect(() => {
    if (since === undefined && stage !== "preparing") return;
    const tick = setInterval(() => setNow(Date.now()), stage === "preparing" ? 500 : 1000);
    return () => clearInterval(tick);
  }, [since, stage]);

  // It rings while the call connects, until the agent answers; a wait of more than a moment says why.
  const ringing = stage === "calling" || stage === "preparing";
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!ringing) return;
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, [ringing]);
  useEffect(() => {
    if (!ringing || !chosen.current.sound || greeted.current !== undefined) return;
    const tone = ringback();
    return () => tone.stop();
  }, [ringing]);

  // What calls need may have changed since the button first asked (a model or the voice set up meanwhile).
  useEffect(() => {
    void loadCallStatus();
    // The voice starts loading now, while the owner picks: the call begins without a wait.
    void client.call("calls.prepare", {}).catch(() => {});
  }, []);

  // Closing the card hangs up.
  useEffect(
    () => () => {
      hungUp.current = true;
      starting.current?.abort();
      line.current?.hangUp();
    },
    [],
  );

  const finish = (reason?: MessageKey) => {
    line.current = undefined;
    calls.set({ live: undefined });
    void loadCallStatus();
    if (hungUp.current || (quick.current && !reason)) {
      closeCall();
      return;
    }
    setProblem(reason);
    setPartial("");
    setStage("ended");
  };

  const onFrame = (f: CallFrame) => {
    if (f.type === "preparing") {
      setStage("preparing");
      const { progress, left_s } = f;
      if (progress !== undefined) setPrep((p) => nextPrep(p, { progress, left: left_s ?? 0 }, Date.now()));
    } else if (f.type === "ready") {
      setStage("live");
      setSince((s) => s ?? Date.now());
    } else if (f.type === "partial") setPartial(f.text);
    else if (f.type === "state") {
      setTalk(f.state);
      setStage("live");
      setSince((s) => s ?? Date.now());
      if (f.state !== "listening" && f.state !== "transcribing") setPartial("");
    } else if (f.type === "end") finish(END_REASON[f.reason]);
  };

  // `byName`: the call the voice's name placed, the only one the greeting played for.
  const start = async (byName = false) => {
    if (!agent) return;
    quick.current = mode === "quick";
    greeted.current = byName && quick.current ? greetedUntil : undefined;
    hungUp.current = false;
    starting.current?.abort();
    const pending = new AbortController();
    starting.current = pending;
    setProblem(undefined);
    setPartial("");
    setSince(undefined);
    setTalk("listening");
    setStage("calling");
    setPrep(undefined);
    let mic: MediaStream;
    try {
      mic = await openMic();
    } catch {
      setProblem("callCard.mic");
      setStage("ended");
      return;
    }
    const stop = () => {
      for (const track of mic.getTracks()) track.stop();
    };
    if (pending.signal.aborted) {
      stop();
      return;
    }
    try {
      line.current = await openLine(
        mic,
        async () => {
          pending.signal.throwIfAborted();
          const placed = await client.call("calls.start", {
            agent_id: agent.id,
            voice,
            locale,
            ...(thread ? { thread } : {}),
            ...(quick.current ? { mode: "quick" as const } : {}),
            ...(greeted.current !== undefined ? { greeted: true } : {}),
          });
          if (pending.signal.aborted) {
            await client.call("calls.end", { thread_id: placed.thread_id });
            pending.signal.throwIfAborted();
          }
          calls.set({ live: placed.thread_id, card: { thread: placed.thread_id } });
          return placed.ticket;
        },
        {
          frame: onFrame,
          closed: (ended) => {
            if (!ended) finish(hungUp.current ? undefined : "callCard.end.network");
          },
        },
        greeted.current,
        pending.signal,
      );
    } catch (err) {
      stop();
      if (pending.signal.aborted) return;
      finish((err as { code?: string }).code === "conflict" ? "callCard.busy" : "callCard.failed");
      return;
    }
    line.current.setMuted(chosen.current.muted);
    line.current.setSound(chosen.current.sound);
    if (hungUp.current) line.current.hangUp();
  };

  const autoStarted = useRef(false);
  useEffect(() => {
    if (mode !== "quick" || autoStarted.current || !agent || status?.ready !== true) return;
    autoStarted.current = true;
    void start(true);
  });

  const hangUp = () => {
    hungUp.current = true;
    starting.current?.abort();
    if (line.current) line.current.hangUp();
    else closeCall();
  };

  const ready = status?.ready !== false;
  const missing = !ready && status?.missing ? status.missing : undefined;
  const busy = stage === "calling" || stage === "preparing" || stage === "live";
  // Greeted, the owner talks right away: the card says it listens while the voice loads.
  const listensEarly = ringing && greeted.current !== undefined;
  const state = listensEarly
    ? t("callCard.listening")
    : stage === "calling"
      ? t("callCard.calling")
      : stage === "preparing"
        ? t("callCard.preparing")
        : stage === "live"
          ? t(`callCard.${talk}`)
          : stage === "ended"
            ? t("callCard.ended")
            : t("call.start", { name });

  return (
    <section
      ref={card}
      className="callcard"
      style={placed.style}
      aria-label={t("callCard.label", { name })}
      data-stage={stage}
      data-small={small ? "" : undefined}
      data-talk={stage === "live" ? talk : undefined}
    >
      <Tooltip content={thread && saved ? t("callCard.openChat") : undefined}>
        <div className="callcard__head" onPointerDown={placed.onPointerDown}>
          <span className="callcard__face">
            {agent ? <AgentFace agent={agent} size={36} /> : <Icons.Phone size={16} aria-hidden="true" />}
          </span>
          <div className="callcard__who">
            <div className="callcard__name">{name}</div>
            <div className="callcard__state" aria-live="polite">
              {state}
            </div>
          </div>
          {since !== undefined && busy && <span className="callcard__time">{clock(now - since)}</span>}
          {busy && (
            <IconButton
              size="sm"
              label={t(small ? "callCard.unfold" : "callCard.fold")}
              icon={small ? <Icons.Maximize2 size={14} /> : <Icons.Minus size={14} />}
              onClick={() => setSmall(!small)}
            />
          )}
          {busy && small && (
            <IconButton
              size="sm"
              className="callcard__hangup"
              label={t("callCard.hangUp")}
              icon={<Icons.PhoneOff size={14} />}
              onClick={hangUp}
            />
          )}
          {!busy && <IconButton size="sm" label={t("common.close")} icon={<Icons.X size={14} />} onClick={closeCall} />}
        </div>
      </Tooltip>
      {small && busy ? null : (
        <>
          {stage === "live" && partial && <p className="callcard__caption">{partial}</p>}
          {stage === "preparing" && prep && !listensEarly && <PrepareBar prep={prep} now={now} />}
          {(stage === "preparing" || (ringing && slow)) && !prep && !listensEarly && (
            <p className="callcard__hint">{t("callCard.preparingHint")}</p>
          )}
          {(problem || (missing && !busy)) && (
            <p className="callcard__problem" role="alert">
              {t(problem ?? (missing ? `callCard.missing.${missing}` : "callCard.failed"), { name })}
            </p>
          )}
          {!problem &&
            !busy &&
            (missing === "off" ||
              missing === "model" ||
              missing === "speech" ||
              missing === "transcription" ||
              missing === "platform") && (
              <Button
                size="sm"
                variant="secondary"
                fullWidth
                onClick={() => {
                  closeCall();
                  go.config(missing === "model" ? "engines" : "calls");
                }}
              >
                {t(missing === "model" ? "callCard.openModels" : "callCard.openVoices")}
              </Button>
            )}
          {stage === "setup" && status?.engine === "services" && status.ready && (
            <p className="callcard__hint">{t("callCard.serviceVoice")}</p>
          )}
          {stage === "setup" && status?.engine !== "services" && (
            <div className="callcard__voice">
              <span>{t("callCard.voice")}</span>
              <SegmentedControl
                size="sm"
                label={t("callCard.voice")}
                value={voice}
                onValueChange={(v) => {
                  const next: CallVoice = v === "male" ? "male" : "female";
                  setPicked((p) => ({ ...p, voice: next }));
                  saveVoice(next);
                }}
                options={[
                  { value: "female", label: t("callCard.female") },
                  { value: "male", label: t("callCard.male") },
                ]}
              />
            </div>
          )}
          {stage === "setup" && status?.engine !== "services" && (
            <div className="callcard__voice">
              <span>{t("callCard.accent")}</span>
              <Select
                size="sm"
                label={t("callCard.accent")}
                value={locale}
                onValueChange={(v) => {
                  const next = LOCALES.find((l) => l === v);
                  if (!next) return;
                  setPicked((p) => ({ ...p, locale: next }));
                  saveLocale(next);
                }}
                options={LOCALES.map((l) => ({ value: l, label: t(`callCard.locale.${l}`) }))}
              />
            </div>
          )}
          {busy ? (
            <div className="callcard__controls">
              <IconButton
                variant="secondary"
                shape="circle"
                label={t(muted ? "callCard.unmute" : "callCard.mute")}
                active={muted}
                icon={muted ? <Icons.MicOff size={16} /> : <Icons.Mic size={16} />}
                onClick={() => {
                  chosen.current.muted = !muted;
                  setMuted(!muted);
                  line.current?.setMuted(!muted);
                }}
              />
              <IconButton
                variant="secondary"
                shape="circle"
                label={t(sound ? "callCard.soundOff" : "callCard.soundOn")}
                active={!sound}
                icon={sound ? <Icons.Volume2 size={16} /> : <Icons.VolumeOff size={16} />}
                onClick={() => {
                  chosen.current.sound = !sound;
                  setSound(!sound);
                  line.current?.setSound(!sound);
                }}
              />
              <Button variant="danger" size="sm" leadingIcon={<Icons.PhoneOff size={14} />} onClick={hangUp}>
                {t("callCard.hangUp")}
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              fullWidth
              leadingIcon={<Icons.Phone size={14} />}
              disabled={!ready || !agent}
              onClick={() => void start()}
            >
              {stage === "ended" ? t("call.again") : t("callCard.call")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

/** Elapsed time as m:ss (h:mm:ss past an hour). */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** The voice loading: a bar that keeps moving between its reports, and about how long is left. */
function PrepareBar({ prep, now }: { prep: Prep; now: number }) {
  const t = useT();
  const { shown, left } = prepareShown(prep, now);
  const text = left > 1.5 ? t("callCard.left", { n: Math.ceil(left) }) : t("callCard.almost");
  return (
    <div className="callcard__prep">
      <Meter
        size="sm"
        label={t("callCard.preparing")}
        max={1}
        segments={[{ value: shown, tone: "brand" }]}
        valueText={text}
      />
      <p className="callcard__hint">{text}</p>
    </div>
  );
}
