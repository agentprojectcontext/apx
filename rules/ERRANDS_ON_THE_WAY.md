# Errands on the way (car mode)

> Engineering design for location-aware errands. Decision: [D-286](DECISIONS.md#d-286). Contract:
> `packages/protocol/src/car.ts`. Lessons carried from v1 (branch `v1`, `rules/android.md` there) are marked **v1**.

The owner's phone tells the core when they drive and where they are. The core finds a place for each open errand
near the way ("buy milk" → the supermarket 900 m ahead) and offers it on the car screen, the phone and the panel,
with answers: go, add as a stop, another place, later, not this trip, no more this trip, done. What the owner picks
is remembered per place, so the places they use come first next time.

It is part of APX, not an extension: it needs code in the APK (car detection, a location service, the Android Auto
screens) and tables and methods in the core, neither of which an extension can bring. It is **off by default**; until
the owner turns it on the phone runs nothing and the core does nothing. A core on a server works the same: the phone
reaches it with its paired key, the app does not need to be open.

## Privacy and compatibility

From 2.18.1, `phone.privacy` and owner-only `phone.configure_privacy` hold two installation-wide choices, separate from telemetry: requested location and trip location. Existing OS permissions and choices are retained; global errands and each phone's participation still start off. Disabling trip location also disables global errands. The core rejects disabled positions before ingestion, rechecks punctual consent after the node reply and never reopens a trip revoked by the owner. Revoked trip ids are tombstoned in settings; ordinary idle expiration remains recoverable.

The native service validates the current trip and privacy before registering location listeners, then validates every five seconds with an independent twelve-second main-handler deadline. A validation the core refuses (errands or trip location off, a new consent revision, a refused key) ends the service, removes listeners, clears local alerts and latches a safety pause that only a local enable clears. A validation with no answer (offline, unavailable, timeout, internal, or the deadline) keeps the trip and retries in 15 s; before the first answer no coordinates are read ([D-287](DECISIONS.md#d-287)). Queued position sends check the local active trip again, and a position with no answer keeps the trip the same way. A persisted trip-consent revision also rejects an off/on that happened while the phone was offline or its process was stopped; a punctual-location change does not revoke this separate trip revision. No pre-trip last-known fix is reused. Two small validation calls per cycle trade extra requests for conservative shutdown; Android suspension can extend scheduling, so the usual seventeen-second detection window is not a hard real-time guarantee.

Both core and APK must be updated. The old APK has no remote GPS shutdown, although the updated core rejects its disabled positions. The updated APK fails closed for trip and punctual location against an old core without the privacy method. Pairing and camera remain independent. The usage-statistics control changes the existing shared `telemetry.set` consent and drops unsent usage counts; lifecycle reports retain their existing policy. See the English/Spanish privacy reference for user instructions and offline limits.

## Pieces

```
phone (APK)                                 core                                     owner
───────────                                 ────                                     ─────
ApxCarListener (notification listener)      car.trip_start ─┐                        Android Auto: APX car app
  Live Android Auto projection       ─────▶ car.position ───┼─▶ trips, matcher ─────▶ phone: heads-up with answers
TripLocationService (FGS, type location)    car.trip_end ───┘   providers (OSM,      panel: trip card (same answers)
  30 s / 150 m, posts over /rpc                                 Google), prefs       chat channel copy (optional)
ApxCarAppService (androidx.car.app)  ◀────── car.trip, car.answer, car.errand
MessagingStyle "APX" conversation    ◀────── offer text; voice reply → car.answer / threads.send to the super-agent
```

## Errands and their place

- An errand is a task with `kind: "errand"`. It gains `place` (`ErrandPlace`): `categories` (best first, from the
  closed `ErrandCategory` list), an optional `brand` ("La Anónima"), or a fixed `at` point (skips the search), and an
  optional `radius_m`.
- **Agents categorise when they create the errand.** The tasks tool's `place` argument lists the categories with
  examples; "papas fritas", "leche", "lavandina" are `supermarket`; "cuaderno", "fotocopias" are `stationery` (in
  Argentina a "librería" sells school supplies; a bookshop is `bookstore`); "pilas" are `supermarket`, `kiosk`,
  `electronics`. Ambiguous items get several categories, best first.
- **A fallback classifier** (`apps/core/src/car/categories.ts`, keywords in Spanish and English) fills categories
  for an errand without them (created in the panel, imported from v1), so no errand is invisible to the search. The
  agent's choice always wins over the keywords.
- The panel and the phone show the place on the errand form: category chips, a brand field, "a fixed place".

## Phones

Each paired phone turns errands on for itself (**Use this phone for errands**, on the phone); APX on the computer
holds the one switch for every phone (`car.configure`) and lists the phones taking part (`car.phones`, table
`car_phones`, one row per device that ever turned errands on or started a trip). From that list the owner turns a
phone off (`car.phone` with its `device_id`): the core ends its trip and refuses its trip starts and points, so the
phone switches itself off on its next point or when its car page reads `car.settings` (`this_phone: false`), as if
its switch had been tapped. Only the phone turns itself back on (`car.phone` without `device_id`), since turning on
starts sharing that phone's location. The super-agent may turn a phone off through `apx_settings`, never on.

## Trips

- Android Auto connection does not require a Maps route or an available errand. `TripController` starts the existing
  location service immediately; its privacy validation still precedes the first location request. The 2.18.2 APK
  adds a text connection notice through `CarConversation`, not speech, `calls.start` or a model request. It waits
  until the core has allowed trip-location sharing and a provider is subscribed; waiting does not consume the
  notice. It uses the existing car message notification so Android Auto can display it. APX does not synthesize
  audio; Android Auto's own settings and controls govern reading notifications aloud. The notice has its own
  notification ID and the reply/mark-as-read actions Android Auto requires. A reply goes directly to the agent,
  whose response updates only this notice; it cannot accept an unrelated pending offer or change its conversation
  lines or topic. Existing offers and their replies remain unchanged. Trip teardown clears both notifications; neither writes chat history.
  Listener loss ends automatic tracking unless the car screen still independently observes a live projection.
  `CarGreetingFlow` claims the trip before posting, persists that claim across service/app reconstruction, and resets
  it on an observed disconnection so reconnecting can notify again. Posting is serialized;
  a denied app/channel permission or a posting failure releases the claim for a later connection update to retry.
  Neither the notice nor its
  Android permission bypasses the two errands opt-ins or the core's live privacy check.
- Only a live Android Auto projection starts or sustains an automatic trip. A Maps route, an ongoing Android Auto
  notification, a screen alone or a saved trip ID is not a connection. A disconnect ends the trip locally even
  when the core is offline. The explicit manual test ends when the phone app leaves the foreground or a projection
  replaces it. `car.trip_start` is idempotent per `trip_id` (a UUID made by the phone).
- `car.position` carries one point (lat, lon, accuracy, speed, heading, time) — never a track. The core keeps the
  last point on the trip row only. The answer carries the new offers, so the phone does not need a socket (**v1**: an
  offer must become buttons within a second; a phone in a tunnel cannot ask).
- A trip with no position for 20 minutes is marked idle (background check `car-trips`, D-171), so a phone that died
  mid-drive does not leave the owner "driving" forever. Only idle expiry allows an ended trip id to reopen, and only
  when no other trip is active: an authorized phone's next point or native privacy reannouncement recovers it
  (D-287). Explicit trip end, global
  consent revocation and per-phone disable are not idle expiry. Disabling and reenabling a phone invalidates its
  previous trips, including idle ones. Trip state and consent revisions survive a core restart.

## The matcher (per position)

1. Skip when: car mode off, no active trip, trip silenced, accuracy worse than 300 m, or another offer went out less
   than 45 s ago.
2. Open errands = tasks with `kind = errand`, `state = open`, not proposed, not held for this trip.
3. For each errand, candidates: its fixed place, or the places of its categories near the point (see Providers),
   filtered by brand, without places the owner avoids or declined this trip, and without those known to be closed.
4. **Reach** follows the owner's setting and the speed: `near` 600 m, `normal` 1.5 km, `far` 4 km, stretched to
   90 s of driving at the current speed (capped at twice the base). Behind the car (more than 100° off the heading
   when moving faster than 4 m/s) counts only within 300 m.
5. **Score** (lower is better) = distance ahead in metres × (1.6 if behind-ish) − preference bonus (preferred:
   −600 m, accepted before: −150 m per acceptance, up to −600 m; declined: +300 m each) − open-now bonus (known
   open: −200 m; closes within the hour: +300 m) − rating bonus (Google, (rating − 4) × 200 m).
6. Send at most **one offer per position**, the best-scoring errand within reach. **One-shot per (trip, errand)**,
   not per place (**v1**: per-place keys sent eight messages in ninety seconds through one town). The one-shot burns
   only when the offer is actually sent (**v1**).
7. `next` removes that place for this trip and lets the same errand be offered again at the next candidate;
   `later` holds the errand 15 minutes or 3 km, whichever comes later; `skip` holds it for the trip; `silence`
   stops every offer for the trip; `done` closes the task; `navigate` / `add_stop` record "going" and lock the
   errand to that place for the trip.

## Providers

- `PlaceProvider.search({ lat, lon, radius_m }, categories) → CarPlace[]`.
- **OpenStreetMap (default, keyless)**: Overpass, one query per tile (geohash-6 cells covering the circle) for every category's tags at once, cached in the `car_places` table for 7 days (ODbL allows storing,
  with credit "© OpenStreetMap contributors" on screens that list places). Public instances in order with a 10 s
  deadline; at most one request in flight and one every 2 s. `opening_hours` is evaluated by `car/hours.ts` (the
  common subset; anything else stays unknown — no dependency); most shops in Argentina have no hours (~10%).
- **Public Overpass is slow** (a 1 km city area took 48 s on a busy night; cached, 1 ms). A search never blocks a
  position: the request path reads only the cache and the trip's plan, fetches run in the background (warming the
  area ahead of the car at trip start and as it moves), and an offer found when a fetch lands is stored and handed to
  the phone with its next position.
- **Google Places (New), optional**: the owner's key, saved as a secret (`secret://car-google-key`). Text Search
  with `includedType`, `openNow` off and the Pro field mask (`id, displayName, location, types,
  formattedAddress, currentOpeningHours.openNow, rating`), location bias around the point. Only the place id and
  the owner's own answers are stored; names and hours are fetched fresh and kept only in memory for the trip
  (Google's terms). The settings say the owner needs billing on their Google project and should cap the daily
  quota; one person's use fits the free monthly caps.
- Both fail closed: a provider error means no offer, never a guess.

## Preferred places

- `car_place_prefs`: one row per place key with `accepted`, `declined`, `done`, the owner's explicit `choice`
  (`prefer` / `avoid`), categories, name and point (for Google: the name the owner was shown is not stored; the row
  keeps the id and point for at most 30 days unless the owner pins it, then the name is fetched when listed).
- Answers update it: `navigate`/`add_stop` → accepted; `next` → declined; `done` after going → done.
- The panel lists them ("Lugares que usás") with prefer / avoid / forget. Agents read them through `apx_settings`
  so "the bakery I always go to" has an answer.

## Delivery

- **Car**: the APX car app (androidx.car.app, category POI) shows the trip: waiting offers first, then open errands
  with their best place, and a "Hablar con Roby" row. An offer opens a screen with its answers. `navigate` uses the
  car host's single-place navigation intent, with the phone link as fallback. `add_stop` must bypass that single-place
  intent and open the complete Maps URL on the phone, preserving its final destination and waypoints. A missing stop
  URL never falls back to `navigate`; an accepted open request does not prove visible guidance on the car. Navigation
  consumers use the refreshed `car.answer` offer, not the pending notification's snapshot. A failed or timed-out
  `add_stop` answer cannot open that cached route. Spoken replies report a refused navigation handoff separately
  from a failed recording; car-host navigation runs on the main thread and returns its actual acceptance result.
  Open a pending offer in the car app to see its answers. The current
  `PlaceListMapTemplate` does not support a transient car alert: Android Auto cancels alerts outside a compatible
  navigation template ([`AppManager.showAlert`](https://developer.android.com/reference/androidx/car/app/AppManager#showAlert(androidx.car.app.model.Alert))).
  Calling `showAlert` without an exception does not prove the host displayed it.
- **Car without opening the app**: Android Auto only shows *messaging* notifications, with reply and mark-as-read
  (**v1**: a four-button card was discarded, `No semantic reply action found`). So the offer also goes out as a
  message in an "APX" conversation; Android Auto reads it aloud and the owner answers by voice ("voy", "después",
  "otro", "no", "ya está", "no me avises más"); the phone maps the reply to an action, or sends anything else to
  the super-agent as a message. The same conversation is the "talk to Roby" path in the car.
- **Phone**: a heads-up notification with the main answers, on its own channel (silent but vibrating: **v1**, a
  channel with neither never pops up on One UI).
- **Panel**: a `car.updated` event; the panel shows the trip and its offers with the same answers.
- **Chat channel**: optional copy with buttons (`tell_in_chat`), through the home channel.
- The wording leads with the errand, then the place, then the distance; the spoken text has no emoji and spells
  units out ("a un kilómetro y medio") (**v1**).

## Driving context

- While a trip is active the super-agent's turn input says the owner is driving, so it answers briefly, and with
  `voice_while_driving` its channel replies carry a voice note.

## Android specifics

- Detection: a `NotificationListenerService` (special access the owner grants once) watches Android Auto's session
  notification (`com.google.android.projection.gearhead`, persistent by `FLAG_ONGOING_EVENT` **or**
  `FLAG_FOREGROUND_SERVICE` — **v1**: an A55 posts the latter only) and Google Maps' navigation notification.
  Notifications only prompt a connection check or provide destination context. `CarProjection` observes AndroidX
  `CarConnection` while errands are enabled with a listener or car screen. During projection only, it asks for a
  fresh snapshot every 10 seconds, allowing 5 seconds for the reply (subject to Android scheduling). Silence ends
  tracking; the network privacy check is independent. No location polling is needed to detect a car.
- Location: a foreground service of type `location`, started by the trip and stopped with it. Starting it from
  Android Auto while APX is in the background or the phone is locked also needs `ACCESS_BACKGROUND_LOCATION`
  on Android29+. Car mode lists this separately, explains why, and opens the permission request/settings only
  after the owner's confirmation. Declining never reopens settings automatically. This Android permission does
  not alter either errands switch or core trip-location privacy; location still stops with the trip. A refused
  start is logged and retried when the app is opened. See [D-293](DECISIONS.md#d-293).
- The service and the car app call the core over HTTP `/rpc/<method>` with the phone's own key; the JS app hands
  the address and key to the native side when car mode is turned on and clears them when unpaired.
- Sideloaded builds: Android Auto shows a car app that is not from Play only with *Unknown sources* on in Android
  Auto's developer settings. The phone's car mode screen says how.
- Car screens: the trip is a `PlaceListMapTemplate` (needs `androidx.car.app.MAP_TEMPLATES`): every row has a distance
  span or is browsable, a tinted pin image (a row takes an image or a marker, not both), and "Talk to <agent>" is
  in the action strip. Answer screens are plain lists. A screen that fails to build shows a message: the car app
  shares the phone app's process, so a thrown template stops both. An errand with no place runs `car.preview` at the
  authorized trip's cached point when opened. Map centering shares that cache: neither path reads Android's
  last-known location separately. The cache is tied to the current trip and consent revision, cleared when tracking
  stops, and unavailable until the privacy-checked listener supplies a fix. A device-authenticated `car.preview`
  requires that device's active, positioned, consent-current trip and reuses its core position, ignoring supplied
  coordinates; revocation during a search also rejects its result. Explicit owner-picked point previews remain
  available without a phone trip. Native status reports actual `tracking` independently of a requested `trip`;
  a refused start must not show a trip in progress. The phone's offers follow `car.trip` (`CarAlertStore.sync`),
  so one answered elsewhere or deleted leaves.
- An app update can leave the notification listener unbound; opening the app or the car app asks Android to rebind
  it, and the car app open counts as the car connected.
- Testing: the Desktop Head Unit (DHU) over `adb forward tcp:5277 tcp:5277`. Use DHU 2.1 (`sdkmanager --channel=1
  "extras;google;auto"`) and give it a position (`location <lat> <lon>` on its console): DHU 2.0 leaves the places
  map at 0,0.

## Widget

Android Auto gives no dashboard card to a points-of-interest app: the home screen holds navigation, media and
calls, and a message-style notification is the only thing that floats over it. The phone app therefore has a plain
home-screen widget (`ApxCarWidget`, RemoteViews): up to four errands near the way from `car.trip`, offers waiting
for an answer first, each with its closest place and distance; a row records "going" and opens the route (the same
path as the notification), or a line says nothing is near. It reads again when offers change, a trip starts or
ends, and at most once a minute while driving; never on a timer of its own. Google announced in May 2026 that phone widgets reach
Android Auto during the year; this widget needs no change for that. A media session to borrow the media card was
ruled out: it would take the place of the owner's music and Play admits only audio apps as media.

## Out of scope (for now)

- iOS / CarPlay.
- Route-aware detours (Search Along Route, OSRM): the heading cone is the first version; the provider interface
  takes an optional route so it can be added without changing callers.
- Self-hosted OSM extracts.
