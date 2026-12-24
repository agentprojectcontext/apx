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

/** The apps offered at first; the rest are one tap away. */
const FIRST = ["whatsapp", "telegram", "discord", "email"] as const;
const REST = CHANNEL_KIND_IDS.filter((k) => !(FIRST as readonly string[]).includes(k));
/** Those named under "Another app". */
const NAMED = ["slack", "signal", "sms"] as const;

/** Which app people write on; iMessage, one per Mac, opens its settings when it is on. */
export function KindPicker() {
  const t = useT();
  const channels = useChannels((s) => s.channels);
  const [all, setAll] = useState(false);
  const pick = (kind: ChannelKind) => {
    const only = kind === "imessage" ? channels.find((c) => c.type === kind) : undefined;
    if (only) go.channelSettings(kind, only.id);
    else go.newChannel(kind);
  };
  return (
    <Dialog
      title={t("new.title")}
      description={t("new.lead")}
      closeLabel={t("common.close")}
      open
      onOpenChange={(open) => !open && go.closeChannelDialogs()}
    >
      <div className="chpick">
        {FIRST.map((kind) => (
          <PickRow
            key={kind}
            className="chpick__kind"
            leading={<KindTile kind={kind} size={24} />}
            title={t(CHANNEL_KINDS[kind].name)}
            description={t(`new.how.${kind}`)}
            trailing={<Icons.ChevronRight size={16} />}
            onClick={() => pick(kind)}
          />
        ))}
        {all ? (
          REST.map((kind) => (
            <PickRow
              key={kind}
              className="chpick__kind"
              leading={<KindTile kind={kind} size={24} />}
              title={t(CHANNEL_KINDS[kind].name)}
              description={t(`chs.how.${kind}`)}
              trailing={<Icons.ChevronRight size={16} />}
              onClick={() => pick(kind)}
            />
          ))
        ) : (
          <PickRow
            className="chpick__kind"
            leading={<Icons.Plus size={18} />}
            title={t("new.other")}
            description={t("new.otherHint", {
              names: NAMED.map((k) => t(CHANNEL_KINDS[k].name)).join(", "),
              n: REST.length - NAMED.length,
            })}
            trailing={<Icons.ChevronDown size={16} />}
            onClick={() => setAll(true)}
          />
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
