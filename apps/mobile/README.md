# @apx/mobile

APX on the phone (Expo SDK 57, iOS + Android). It pairs with the owner's core by scanning the QR in Settings › Connections › Devices
(or an `apx://pair?…` link, or the address and code typed by hand), keeps its own key in the system's secure storage,
and shows the super-agent's chat (Home) live over the socket. Revoking the device in the panel sends it back to
pairing.

It installs on its own, outside the pnpm workspace, so React Native never weighs on the core's or the panel's install:

```bash
cd apps/mobile
npm install
npm run typecheck && npm test        # types, and the pure pairing logic (node:test)
npx expo start                       # Expo Go or a dev build; the core must listen on the network:
                                     # APX_HOST=0.0.0.0 APX_TOKEN=… pnpm dev (or reach it through Tailscale)
```

It reads the protocol's client from `packages/protocol/src` (no zod reaches the phone: the core validates).
The native adapter injects `expo-crypto` UUIDs: Hermes does not provide the browser's global Web Crypto API.

## Reading documents

Chat document cards open inside APX with a back arrow. Android Back also returns to the same mounted conversation, preserving its draft and reading position. A document card reads its shared snapshot, not the original file. Markdown and text files in the chat's change summary open through the core's scoped file access: they show the current file, which may differ from an earlier snapshot.

Missing, inaccessible, binary or oversized documents show an explanation. Temporary read failures offer Retry. File previews retain the core's 256 KB limit and show a truncation notice when needed; shared document snapshots use the protocol's 400,000-byte limit. Other attachments keep their existing preview or download behavior. Document code fences stay literal: they cannot mount chat cards, remote images or actions. Change rows pass their recorded message and part to `files.read`; the core validates the stored folder, relative path and scratch kind before reading. If the chat's working folder moved, an old row cannot silently substitute a same-named file; matching an old path's current symlink target is not proof of its recorded folder. Markdown parsing shares a 4,096-unit structural budget, caps recursive depth at 16 and inline input at 8,192 characters, and falls back to the complete literal text if a budget is exceeded. These limits also protect chat Markdown. Folder checks compare recorded paths, not historical filesystem inodes; previews are current files, not file snapshots.

While paired it also:
- **Lends the phone to the core as a node** (`location`, `camera`): agents get `phone_location` and `phone_photo`
  only while it is connected. A picture is always taken by the owner (the app shows why it is asked); location asks
  the system's permission once.
- **Registers for push** with its Expo push token, when the build has an EAS project id (`APX_EAS_PROJECT_ID`, see
  [Push](#push)). Without one, the owner gives the phone an ntfy address in the panel. Then pick the phone in
  Config › Interruptions › Where notices go: the same budget decides what reaches it.
- **Wakes by voice** (Settings › Despertar por voz, per phone, Android): listens in the background by loudness,
  sends short clips to the core, which transcribes them and checks for the agent's name; then a quick voice request
  opens in a floating panel (needs "display over other apps"). Nothing is kept.

A core on a VPS or reached through Tailscale: choose Tailscale in Settings › Connections › Devices, or run
`apx expose tailscale` on that server and restart the core. Tailscale Serve forwards the tailnet's HTTPS address to
the core on loopback; `apx pair` creates the one-time code. Network settings always belong to the core's machine.

- **Lists chats, tasks and routines as one list**, newest on top, like the panel's Inbox: a task or a routine is one
  row (its latest chat); a task's other chats fold under it, and a routine's chat switches between its runs from its
  header. Messages queued for the agent's next turn wait in a tray above the composer.
- **Keeps the board and the routines**: a task opens its page (title, description, column, priority, who does it, due
  date, project, type, waiting for the owner), closes as done or dropped (a commitment as kept, missed or released),
  reopens, and shows its history; the Tasks section writes new ones. A routine's page edits its name, prompt, agent,
  schedule and commands, turns it on or off and runs it now.
- **Keeps the chats one tap away**: `src/nav` holds the places of the bottom bar (Chats, Inbox, the two sections used last)
  and the menu that jumps to any other, which slides in from the left (`ui/kit/Drawer.tsx`) with its button or a swipe.
  `ui/kit/TopBar.tsx` is the top of every screen: the menu, or the way back on a page opened over a section, then the
  page's own buttons. A row above the bar leads back to the last chat. Every move goes through `ui/motion.ts`: on the
  UI thread, and none for whoever asked the phone to remove animations.
- **Shows the pinned widgets and apps** (menu › Apps): each opens full screen in a WebView with the panel's strict CSP
  (inline code only, no network, no navigation) and the phone's light or dark colors. It keeps its own store and
  database, and asks the services it declares through the core, which holds their keys; a widget's `sendPrompt()` after
  a real touch goes to its thread, as in the panel.

The unpaired screen first offers **Scan QR code** and **Use URL and code**. Only the selected method opens; switching methods keeps the typed address and code, and the camera permission is requested only after choosing QR. A pasted `apx://pair?…` link also works in the address field. Configured Android builds offer **Continue with Google** first. See [the private phone directory](../../firebase/README.md#pairing-a-phone-with-google) for client registration, eligibility and the owner approval flow.

The local Expo module `ApxGoogleLink` uses AndroidX Credential Manager, its Play Services adapter and Google ID because Expo's camera, crypto and push modules cannot present the native Google account picker or return a Google identity assertion. A build offers it when `APX_PHONE_GOOGLE_WEB_CLIENT_ID` is set (a repo variable in CI). The Firebase project and its public key come from `APX_ACCOUNT_CLIENT`, the JSON the core's builds use; a local build can name them with `APX_PHONE_FIREBASE_PROJECT` and `APX_PHONE_FIREBASE_API_KEY` instead. A build that sets the web client without them stops with an error. These are public client values, separate from push configuration. No desktop secret belongs in a phone build. Without the module or the web client only QR and manual pairing appear. Google opens its picker only for an APK signed with a certificate registered in that project, so an APK signed with the template's debug key cannot use the production one. The web client ID is the audience for the native Google assertion. Firebase validates it. One available computer opens directly, several are listed by host name, and an empty list offers an account switch. Android generates a private device token, verifies the core's P-256 signatures with the platform and saves only the device token and connection details in SecureStore after approval and after the person types the code shown on the computer that holds the request. Five wrong codes cancel the request, and the phone says so before starting over. Closing the comparison cancels the pending request when reachable. Otherwise it expires within three minutes.
Revoked credentials return to pairing on the next launch; an unreachable core keeps the existing pairing for offline use.

## Design and UI kit

The screens follow the APX Mobile design (the panel's minimal look, dark mode). Colors and radii come from
`packages/ui/src/styles/tokens.css` through `npm run sync:design`, which writes `src/ui/tokens.ts` (with the answer
cards' padding, gap and top line taken from APX Kit's `packages/surfaces/src/kit/apx-kit-cards.css`, so a card changed
in the kit changes here after a sync) along with the icons, blob eyes, engine marks, the panel's routine slot logic (`src/routines/slots.ts`, `cron.ts`) and the board's
due dates and task history (`src/tasks/when.ts`, `history.ts`); never edit
those files by hand. A change to the kit, `packages/ui` or those panel files runs the sync in the same change; `pnpm
check:design-sync` (in `preflight`) fails while one is behind. Screens are built from `src/ui/kit` (buttons, chips, tags, cards, list groups, the switch,
segmented control, spinner, top bar, menu drawer, bottom sheet, tab bar), so a style changes in one place. Every word on screen
goes through `src/i18n` (English, Spanish).

Metro watches files only outside CI mode: start it without `CI=1`, or saved changes never reach the phone.

## Chat keyboard checks

Use an isolated core and a lab Android device or AVD. Check the normal composer and a long question card near the
bottom of the transcript with the IME open: both the focused field and Send must stay visible. Cover multiline text,
switching fields, scrolling, closing/reopening the keyboard, a small display and gesture navigation. Record the Android
API and dimensions; an AVD check does not establish behavior on every vendor's IME. Type characters and line breaks,
not only a bulk replacement: Android can scroll the caret again after each edit. Check the settled native viewport and
send with one tap while the keyboard remains open. Focus measurements must discard superseded native scroll/layout
responses and use the reported scroll offset, not a requested offset that Android has not applied yet.

Keep the existing keyboard inset adjustment as the single owner of screen space. Answer-card focus scrolls within the
resulting transcript viewport rather than adding a second keyboard spacer.

## Native notifications

Android creates a high-importance `default` channel before requesting notification permission. Unread
`notification.updated` events produce native notifications while the live connection runs. A notification opens
its conversation; duplicate updates of the same notice do not create additional alerts. News about the chat on
screen stays quiet (opening a chat also clears its notifications from the tray), and a notice read elsewhere leaves
it. A remote push carrying `data.thread_id` opens its chat the same way. Settings shows the delivery
status and provides a local notification preview.

Local permission does not guarantee delivery after the OS suspends or closes the app: that needs push (below).
Select the paired device as the destination in the core's interruption settings. Missing configuration is displayed
explicitly; no permanent background service is started.

## Push

Two ways reach a phone whose app is closed. Settings on the phone says which one is active.

**ntfy, today, no account.** The core posts each notice to an ntfy topic and the ntfy app on the phone shows it;
tapping it opens APX on its chat (`apx://open?t=<thread>`).

1. Install ntfy on the phone (Play Store or F-Droid) and subscribe to a long random topic, e.g.
   `apx-<20 random letters>` on `ntfy.sh`. The topic name is the only key: whoever knows it reads the notices. A
   self-hosted ntfy keeps the text off the public server, and has no daily limit (ntfy.sh's free tier caps what one
   core may send).
2. In the panel: Settings › Connections › Devices › the phone › Set up notifications, paste `https://ntfy.sh/<topic>`,
   Use for push.
3. Config › Interruptions › Where notices go: the phone.

**Expo push, once the owner has the accounts.** The app registers its Expo push token by itself; the core sends to
Expo's service with no credential of its own. A build needs two values, both read by `app.config.js` from the
environment (never committed):

| Variable | What | CI |
|---|---|---|
| `APX_EAS_PROJECT_ID` | the EAS project's id | repo variable `APX_EAS_PROJECT_ID` |
| `APX_GOOGLE_SERVICES_FILE` | path to the Firebase app's `google-services.json` (Android needs FCM) | repo secret `ANDROID_GOOGLE_SERVICES_JSON_BASE64` (the file in base64) |

Owner steps, once:

1. Expo: sign in (`npx expo login`, free account), then in `apps/mobile` run `npx eas-cli@latest init` and create the
   project. It prints the project id (a UUID); with a dynamic config it does not write it anywhere. Save it as the
   repo variable `APX_EAS_PROJECT_ID` (GitHub › Settings › Secrets and variables › Actions › Variables).
2. Firebase: in the console create a project, add an Android app with package `dev.apx.mobile`, download
   `google-services.json`, and save `base64 -i google-services.json` as the repo secret
   `ANDROID_GOOGLE_SERVICES_JSON_BASE64`.
3. FCM for Expo: Firebase › Project settings › Service accounts › Generate new private key; upload that JSON with
   `APX_EAS_PROJECT_ID=<id> npx eas-cli@latest credentials -p android` from `apps/mobile` (the id is not in app.json;
   `eas.json` is there only for this command) › Google Service Account › FCM V1 (or on expo.dev ›
   the project › Credentials). Keep Expo's "enhanced push security" off: the core sends without an access token.
4. iOS later: an APNs key through `eas credentials` (needs the Apple Developer account).
5. The next tag builds an APK that registers for push; Settings on the phone says "Push service registered".

Set both or neither: a project id without the Firebase file makes Android refuse the token (Settings shows the error).

## Car mode (Android)

Errands on the way ([design](../../rules/ERRANDS_ON_THE_WAY.md)) has a native side in `modules/apx-car`, an Expo
local module that autolinking picks up from `./modules`; `plugins/with-car-mode.js` declares its services, receiver
and permissions in the manifest. The JS app only hands it the core's address, this phone's key and whether car mode
is on (`src/car/native.ts`); the native side calls the core's `car.*` methods over `/rpc` itself, so it works with the
app closed. Its pure parts (Android Auto and Maps detection, spoken replies) have JVM tests:

```bash
npx expo prebuild --platform android --no-install
(cd android && ./gradlew :apx-car:testDebugUnitTest)
```

On a car, a sideloaded APK's car app shows only with Android Auto's developer setting *Unknown sources* on. Without a
car: Android Auto › developer settings › Start head unit server, then
`adb forward tcp:5277 tcp:5277` and run the Desktop Head Unit (`$ANDROID_HOME/extras/google/auto/desktop-head-unit`).

## Release build

CI (`release.yml`, job `android`) runs `expo prebuild` and `./gradlew assembleRelease`, signed with the repo's key.
`app.config.js` derives from `app.json`'s version (set from the tag):

- **versionCode** `major*10000 + minor*100 + patch` (2.0.10 → 20010), so each release installs over the one before
  (minor and patch stay under 100). iOS's build number is the same.
- **ABIs**: arm64-v8a only (42 MB instead of 106 MB with all four). `APX_ANDROID_ABIS=armeabi-v7a,arm64-v8a,x86_64`
  builds others, locally or in CI (the workflow's `android_abis` input, or the repo variable `APX_ANDROID_ABIS`).

Locally, `npm run android:release` does the same with a JDK Gradle accepts: Android builds need Java 17 or 21, and a
newer default Java fails while compiling native modules. It takes `JAVA_HOME` if it points at one, else finds one
(`brew install openjdk@17` on macOS), runs the prebuild only when `android/` is missing, and prints the APK's path.

```bash
npm run android:release
```
