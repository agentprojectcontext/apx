import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";
import { nativeVoice } from "../modules/apx-voice";
import { APP_CLIENT } from "./appInfo";
import type { Creds } from "./creds";
import { t } from "./i18n";
import { soundsFor } from "./noticeSound";
import { permissionState, shouldAsk } from "./notificationPermission";
import { ApxClient } from "./protocol";
import { soundPrefs } from "./sounds";

/**
 * Android fixes a channel's sound and whether it pops up when it is made. What the owner asked to be told pops up; news
 * waits in the status bar, with or without sound. The phone's own link (modules/apx-voice AlertService) uses the same.
 */
const SOUND_CHANNEL = "apx-sound";
const NEWS_SOUND_CHANNEL = "apx-news-sound";
const NEWS_CHANNEL = "apx-news";
const SOUND_FILE = "message.wav";

export type NotificationStatus = {
  /**
   * `off`: not turned on yet, the owner can still be asked; `denied`: only the system settings can turn it on;
   * `registering`: allowed, and this phone's push address is on its way to the core.
   */
  state: "checking" | "off" | "denied" | "local" | "registering" | "push" | "error";
  /** With `push`: Expo's service, or the ntfy app holding the address the owner gave this phone in the panel. */
  via?: "expo" | "ntfy";
  detail?: string;
  localEnabled?: boolean;
};

const projectId = (): string | undefined =>
  Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;

/** A build with Firebase and an EAS project reaches the phone by push on its own; one without needs ntfy. */
export const pushBuild = (): boolean => Boolean(projectId());

/** Getting a push token can hang (no Play services, no network): past this the card says so instead of waiting. */
const PUSH_DEADLINE_MS = 20_000;
const delivered = new Set<string>();
let remoteDevice: string | undefined;
/** The chat on screen: news about it is already in front of the owner. */
let viewing: string | undefined;

/** The open chat changed; its notifications in the tray go away, the owner is reading it. */
export function setViewingThread(threadId: string | undefined): void {
  viewing = threadId;
  if (threadId) void dismissThread(threadId).catch(() => undefined);
}

/** Whether an alert about this chat would only repeat what is on screen. */
export function onScreen(threadId: string | undefined, appState: string = AppState.currentState): boolean {
  return Boolean(threadId && threadId === viewing && appState === "active");
}

async function dismissThread(threadId: string) {
  const shown = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    shown
      .filter((item) => item.request.content.data?.thread_id === threadId)
      .map((item) => Notifications.dismissNotificationAsync(item.request.identifier)),
  );
}

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data;
    const local = data?.source === "apx-live";
    // In the app, a remote push repeats the live notice; about the chat on screen, neither sounds.
    const thread = typeof data?.thread_id === "string" ? data.thread_id : undefined;
    const show = !(remoteDevice && AppState.currentState === "active" && !local) && !onScreen(thread);
    const sound = show && data?.sound !== false;
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: sound, shouldSetBadge: show };
  },
});

/** Android needs a channel before requesting permission or a device push token. `request`: the owner tapped to ask. */
async function permission(request: boolean) {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "APX",
      // No `sound`: a name here means a bundled file; leaving it out keeps the system's notification sound.
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: "#3ec98b",
    });
    await Notifications.setNotificationChannelAsync(SOUND_CHANNEL, {
      name: "APX",
      sound: SOUND_FILE,
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: "#3ec98b",
    });
    await Notifications.setNotificationChannelAsync(NEWS_SOUND_CHANNEL, {
      name: t("newsSoundChannel"),
      sound: SOUND_FILE,
      importance: Notifications.AndroidImportance.DEFAULT,
    });
    await Notifications.setNotificationChannelAsync(NEWS_CHANNEL, {
      name: t("newsChannel"),
      sound: null,
      enableVibrate: false,
      importance: Notifications.AndroidImportance.LOW,
    });
    // The quiet one of before popped up too, and a channel cannot be made calmer.
    await Notifications.deleteNotificationChannelAsync("apx-quiet");
  }
  const read = (result: Notifications.NotificationPermissionsStatus) =>
    permissionState({
      granted: result.granted,
      canAskAgain: result.canAskAgain,
      provisional: result.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
    });
  const state = read(await Notifications.getPermissionsAsync());
  return shouldAsk(state, request) ? read(await Notifications.requestPermissionsAsync()) : state;
}

// One status for the whole app: the home screen and Settings read the same one, and push registers once.
let status: NotificationStatus = { state: "checking" };
const listeners = new Set<(next: NotificationStatus) => void>();
let pushedFor: string | undefined;
let running: Promise<void> | undefined;

const publish = (next: NotificationStatus) => {
  status = next;
  for (const listen of listeners) listen(next);
};

export const notificationStatus = (): NotificationStatus => status;

export function onNotificationStatus(listen: (next: NotificationStatus) => void): () => void {
  listeners.add(listen);
  return () => listeners.delete(listen);
}

/**
 * Reads the permission (asking it when `request`, the owner's tap) and shows it at once; then, allowed, registers
 * this phone's push with the core once per session. Never reports push while only local notifications work.
 */
export function refreshNotifications(creds?: Creds, request = false): Promise<void> {
  if (running && !request) return running;
  const run = (async () => {
    let state: Awaited<ReturnType<typeof permission>>;
    try {
      state = await permission(request);
    } catch (error) {
      return publish({ state: "error", detail: error instanceof Error ? error.message : String(error) });
    }
    if (state !== "granted") return publish({ state });
    if (!creds) return publish({ state: "local" });
    if (pushedFor === creds.device && status.state === "push") return;
    publish({ state: pushBuild() ? "registering" : "local", localEnabled: true });
    publish(await registerPush(creds));
  })().finally(() => {
    if (running === run) running = undefined;
  });
  running = run;
  return run;
}

async function registerPush(creds: Creds): Promise<NotificationStatus> {
  const client = new ApxClient({ url: creds.url, token: creds.token, client: APP_CLIENT });
  const id = projectId();
  if (!id) return viaNtfy(client, creds);
  try {
    const { data } = await withDeadline(Notifications.getExpoPushTokenAsync({ projectId: id }), t("pushSlow"));
    await withDeadline(client.call("devices.set_push", { push: { kind: "expo", token: data } }), t("pushSlow"));
    remoteDevice = creds.device;
    pushedFor = creds.device;
    return { state: "push", via: "expo" };
  } catch (error) {
    return { state: "error", localEnabled: true, detail: error instanceof Error ? error.message : String(error) };
  }
}

function withDeadline<T>(work: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), PUSH_DEADLINE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A build without Expo push still reaches the owner when the panel gave this phone an ntfy address. */
async function viaNtfy(client: ApxClient, creds: Creds): Promise<NotificationStatus> {
  try {
    const { devices } = await client.call("devices.list", {});
    if (devices.find((device) => device.id === creds.device)?.push !== "unifiedpush")
      return { state: "local", localEnabled: true };
  } catch {
    return { state: "local", localEnabled: true };
  }
  remoteDevice = creds.device;
  pushedFor = creds.device;
  return { state: "push", via: "ntfy" };
}

/**
 * Translate unread live notices to OS notifications, with sound: not about the chat on screen, and not while the app
 * is away on a device the core reaches by push (that push already sounds). A notice read elsewhere leaves the tray.
 */
export async function showLiveNotice(
  notice: {
    id: string;
    kind?: string;
    ref?: string;
    title: string;
    body: string;
    read_at?: string;
    thread_id?: string;
    rings?: string;
  },
  device: string,
): Promise<void> {
  const key = `${device}:${notice.id}`;
  if (notice.read_at) {
    if (delivered.has(key)) await Notifications.dismissNotificationAsync(`apx-${notice.id}`);
    return;
  }
  if (delivered.has(key) || (!notice.rings && onScreen(notice.thread_id))) return;
  if (remoteDevice === device && AppState.currentState !== "active") return;
  // The phone's own link (modules/apx-voice AlertService) rings the alarms, and shows the rest while APX is away.
  if (notice.rings === "computer") return;
  if (nativeVoice.alerts() && (notice.rings || AppState.currentState !== "active")) return;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) return;
  if (delivered.has(key)) return;
  delivered.add(key);
  if (delivered.size > 500) delivered.delete(delivered.values().next().value ?? "");
  // Which notices sound is the owner's choice on this phone (Settings › Sounds); the rest arrive quiet.
  const sound = Boolean(notice.rings) || soundsFor(notice.kind, soundPrefs().notice);
  try {
    await Notifications.scheduleNotificationAsync({
      identifier: `apx-${notice.id}`,
      content: {
        title: notice.title,
        body: notice.body,
        sound: sound ? SOUND_FILE : false,
        data: { thread_id: notice.thread_id, kind: notice.kind, ref: notice.ref, source: "apx-live", sound },
      },
      trigger:
        Platform.OS === "android"
          ? { channelId: notice.rings ? SOUND_CHANNEL : sound ? NEWS_SOUND_CHANNEL : NEWS_CHANNEL }
          : null,
    });
  } catch (error) {
    delivered.delete(key);
    throw error;
  }
}

export function notificationPreview() {
  const sound = soundPrefs().notice !== "off";
  return Notifications.scheduleNotificationAsync({
    content: {
      title: "APX",
      body: t("notificationPreview"),
      sound: sound ? SOUND_FILE : false,
      data: { source: "apx-live", sound },
    },
    trigger: Platform.OS === "android" ? { channelId: sound ? SOUND_CHANNEL : NEWS_CHANNEL } : null,
  });
}
