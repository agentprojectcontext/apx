// A new channel, in the least it takes: the app, its sign-in, and who answers. Everything else is in its settings.
import type { ChannelInfo } from "@apx/protocol";
import { newAccountLine } from "@apx/protocol/new-account";
import { Button, Dialog, Icons, PickRow, Spinner } from "@apx/ui";
import { useEffect, useRef, useState } from "react";
import { QrCode } from "../../common/QrCode.tsx";
import { PublicAddress } from "../../config/PublicAddress.tsx";
import { draftOf, saveChannel, useChannels } from "../../data/channels.ts";
import { useT } from "../../i18n/index.ts";
import { go } from "../../shell/nav.ts";
import { KindTile } from "../KindIcon.tsx";
import { CHANNEL_KIND_IDS, CHANNEL_KINDS, type ChannelKind } from "../kinds.ts";
import { BotConnect, isBotKind, WEBHOOK_KINDS } from "./BotAccount.tsx";
import { Confirm } from "./Confirm.tsx";
import { EmailConnect } from "./EmailAccount.tsx";
import { IMessageConnect } from "./IMessageAccount.tsx";
import { useFreshChannels } from "./polling.ts";
import type { Create } from "./types.ts";
import { ScanSteps } from "./WhatsAppAccount.tsx";
import { type Answer, FIRST_ANSWER, WhoAnswers } from "./WhoAnswers.tsx";
import { addChannel, finishChannel } from "./writes.ts";

/** The apps people use most, first and larger; the rest follow, a scroll away. */
const MOST_USED = ["whatsapp", "telegram", "email", "discord"] as const;
const REST = CHANNEL_KIND_IDS.filter((k) => !(MOST_USED as readonly string[]).includes(k));

/** Which app people write on; iMessage, one per Mac, opens its settings when it is on. */
export function KindPicker() {
  const t = useT();
  const channels = useChannels((s) => s.channels);
  // Kept as state: the dialog puts its content in the page a moment after this first runs.
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const [below, setBelow] = useState(0);
  // How many apps are still out of sight under the edge, so nobody takes the first ones for all there are.
  const count = (el: HTMLDivElement) => {
    const edge = el.getBoundingClientRect().bottom;
    setBelow(
      [...el.querySelectorAll(".chpick__app")].filter((x) => x.getBoundingClientRect().bottom > edge + 8).length,
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: it only reads the list, watched once it is there
  useEffect(() => {
    if (!list) return;
    const seen = new ResizeObserver(() => count(list));
    seen.observe(list);
    return () => seen.disconnect();
  }, [list]);
  const pick = (kind: ChannelKind) => {
    const only = kind === "imessage" ? channels.find((c) => c.type === kind) : undefined;
    if (only) go.channelSettings(kind, only.id);
    else go.newChannel(kind);
  };
  const app = (kind: ChannelKind, how: string, big = false) => (
    <PickRow
      key={kind}
      className={`chpick__app${big ? " is-big" : ""}`}
      leading={<KindTile kind={kind} size={big ? 44 : 30} />}
      title={t(CHANNEL_KINDS[kind].name)}
      description={how}
      onClick={() => pick(kind)}
    />
  );
  return (
    <Dialog
      size="lg"
      title={t("new.title")}
      description={t("new.lead")}
      closeLabel={t("common.close")}
      open
      className="chpickdlg"
      onOpenChange={(open) => !open && go.closeChannelDialogs()}
    >
      <div className="chpick">
        <div className="chpick__scroll" ref={setList} onScroll={(e) => count(e.currentTarget)}>
          <h3 className="chpick__head">{t("new.mostUsed")}</h3>
          <div className="chpick__grid">{MOST_USED.map((kind) => app(kind, t(`new.how.${kind}`), true))}</div>
          <h3 className="chpick__head">{t("new.rest")}</h3>
          <div className="chpick__grid">{REST.map((kind) => app(kind, t(`chs.how.${kind}`)))}</div>
        </div>
        {below > 0 && (
          <div className="chpick__more">
            <Button
              size="sm"
              variant="secondary"
              trailingIcon={<Icons.ChevronDown size={14} />}
              onClick={() => list?.scrollBy({ top: list.clientHeight * 0.7, behavior: "smooth" })}
            >
              {t("new.more", { n: below })}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Connects a new account and asks who answers there. Leaving before Done leaves nothing behind. */
export function NewChannel({ kind }: { kind: ChannelKind }) {
  const t = useT();
  const app = t(CHANNEL_KINDS[kind].name);
  const [made, setMade] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer>(() => FIRST_ANSWER(kind));
  const channel = useChannels((s) => s.channels.find((c) => c.id === made));
  // Once it connected it is asked who answers, though the app drops for a moment meanwhile.
  const [linked, setLinked] = useState(false);
  const running = channel?.status === "running";
  useEffect(() => {
    if (running) setLinked(true);
  }, [running]);
  useFreshChannels(Boolean(made) && !linked);

  // What this dialog made and nobody finished goes with it, also when the core answers after it closed.
  const left = useRef(false);
  const drop = (id: string | undefined) => {
    left.current = true;
    if (id) void saveChannel(id, null);
  };
  const create: Create = async (account, secret) => {
    if (channel) return saveChannel(channel.id, { ...draftOf(channel), ...account }, secret);
    const id = await addChannel(kind, account, secret);
    if (id && left.current) drop(id);
    else if (id) setMade(id);
    return Boolean(id);
  };
  const leave = () => {
    drop(made);
    go.closeChannelDialogs();
  };
  const back = () => {
    drop(made);
    go.newChannel();
  };
  const finish = async () => {
    if (!made) return;
    setBusy(true);
    const { line, manner, ...who } = answer;
    const ended = await finishChannel(
      made,
      line,
      who.kind === "new"
        ? { kind: "new", name: who.name, ...(manner.trim() ? { personality: manner.trim() } : {}) }
        : who.kind === "agent"
          ? { kind: "agent", agent: who.agent }
          : { kind: "nobody" },
    );
    setBusy(false);
    if (!ended) return;
    go.closeChannelDialogs();
    if (ended.thread) go.thread(ended.thread);
    else go.channel(made);
  };

  if (linked && channel) {
    const at = channel.account ?? channel.email?.address;
    return (
      <Dialog
        title={t(newAccountLine(kind) === "owner" ? "new.title" : "new.who")}
        description={at ? t("new.connected", { app, account: at }) : t("new.connectedOnly", { app })}
        closeLabel={t("common.close")}
        open
        className="chnew"
        onOpenChange={(open) => !open && setAsking(true)}
        footer={
          <Button className="chnew__done" loading={busy} onClick={() => void finish()}>
            {t("common.done")}
          </Button>
        }
      >
        <WhoAnswers kind={kind} answer={answer} onChange={setAnswer} />
        {isBotKind(kind) && WEBHOOK_KINDS.includes(kind) && <PublicAddress channelId={channel.id} />}
        {asking && (
          <Confirm
            title={t("new.leaveTitle")}
            body={t("new.leaveBody", { app })}
            yes={t("new.leaveDo")}
            onYes={leave}
            onClose={() => setAsking(false)}
          />
        )}
      </Dialog>
    );
  }
  return (
    <Dialog
      title={t("new.connect", { app })}
      size={kind === "whatsapp" ? "lg" : "md"}
      closeLabel={t("common.close")}
      open
      className="chnew"
      onOpenChange={(open) => !open && leave()}
      footer={
        <Button variant="ghost" onClick={back}>
          {t("common.back")}
        </Button>
      }
    >
      {channel?.status === "error" && (
        <div className="tgcard__error" role="alert">
          {t("new.retry", { app })} {channel.error}
        </div>
      )}
      {kind === "whatsapp" ? (
        <Scan channel={channel} create={create} />
      ) : channel?.status === "starting" ? (
        <div className="waqr__wait">
          <Spinner size={14} /> {t("tg.status.starting")}
        </div>
      ) : kind === "email" ? (
        <EmailConnect create={create} />
      ) : kind === "imessage" ? (
        <IMessageConnect create={create} />
      ) : isBotKind(kind) ? (
        <BotConnect kind={kind} create={create} />
      ) : null}
    </Dialog>
  );
}

/** WhatsApp's code, asked for as soon as the dialog opens, and how to scan it. */
function Scan({ channel, create }: { channel: ChannelInfo | undefined; create: Create }) {
  const t = useT();
  const asked = useRef(false);
  const [failed, setFailed] = useState(false);
  const ask = () => {
    setFailed(false);
    void create({ self_owner: false }).then((ok) => setFailed(!ok));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the code is asked for once, as the dialog opens
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    ask();
  }, []);
  const stopped = failed || channel?.status === "error";
  return (
    <div className="chnew__scan">
      <div className="chnew__qr">
        {channel?.qr ? (
          <QrCode value={channel.qr} label={t("wa.scan")} />
        ) : stopped ? (
          <Button size="sm" variant="secondary" onClick={ask}>
            {t("new.scan.again")}
          </Button>
        ) : (
          <span className="waqr__wait">
            <Spinner size={14} /> {t("new.scan.wait")}
          </span>
        )}
      </div>
      <div className="chnew__steps">
        <b>{t("new.scan.title")}</b>
        <ScanSteps />
      </div>
    </div>
  );
}
