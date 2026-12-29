---
title: Errands on the way
description: While you drive, APX finds a place for your errands near the way and asks on the car whether to go.
---

Errands are the small things you do while you're out: buy milk, pick up a parcel, get cash. Turn on **In the car**
and APX watches for them while you drive. When you pass near a place where one of them can be done, it tells you on
the car screen, on the phone and in the panel, and you answer with one tap or by voice.

It starts off. Until you turn it on, the phone runs nothing in the background and APX searches for nothing.

## What you need

- The APX app on an Android phone, paired with your APX ([Your phone](/devices/phone/)). It works the same when APX
  runs on a server: the phone talks to it with its own key, and the app does not have to be open.
- An Android Auto connection. Maps can supply a destination, but navigation alone does not start a trip.

## Turn it on

1. Open **Settings › In the car** in APX on your computer and enable **Errands on all phones**.
2. On each participating Android phone, enable **Use this phone for errands**. The two switches are independent and initially off. **Settings › Privacy › Location during trips** must also allow sharing.
3. Allow what the list asks for, one tap each: **Read notifications** (to detect Android Auto and
   read the destination from Maps), **Location**, **Location while APX is closed** and **Notifications**.
   Background location has its own explanation and confirmation before Android opens its permission settings.
   Choose **Allow all the time** to let connecting the car start a trip while APX is in the background or the phone
   is locked. Declining keeps that setup item incomplete; opening APX can still start the trip. This Android
   permission does not turn on either errands switch or **Location during trips**, and does not share location
   outside an authorized trip for errands. Revoke it in Android's app permissions whenever you want.
4. Try it without driving: **Try without a car** uses your location until you stop the test or leave the app.

Turn off **Errands on all phones** on the computer to stop errands everywhere, or **Use this phone for errands** on a phone to stop only that one. The computer also lists your phones under **Phones**: **Turn off** stops one of them from there, and it switches off on its next point. Only the phone turns itself back on. Losing internet does not end an authorized trip. Disconnecting Android Auto stops automatic location tracking on the phone even offline, even if Maps stays open. Remote GPS shutdown needs both the core and APK on 2.18.1 or later; older APKs may keep their GPS running while the updated core discards positions. See [Privacy and telemetry](/reference/privacy/#phone-location-is-a-separate-choice) for timing and compatibility limits.

In the panel, **Settings › In the car** has the rest: how far ahead you want to hear about places, where the places
come from, and whether you also want the offer in your chat (Telegram, WhatsApp…).

:::note[An app not installed from the Play Store]
Android Auto only shows the APX car app when **Unknown sources** is on in Android Auto's developer settings (open
Android Auto's settings, tap **Version** ten times, then the menu › **Developer settings**).
:::

## Errands and where they're done

An errand says what kind of place does it: **Supermarket**, **Pharmacy**, **Stationery**, **Hardware**, **Cash
machine**, **Pick up parcels** and so on. When you ask an agent for one ("remind me to buy chips"), it picks the kind
of place itself; on the task form you can change it, add a brand or chain ("La Anónima") or fix one place ("the post
office on Main Street").

An item sold in several kinds of shop gets them all, best first: batteries are **Supermarket**, **Kiosk**,
**Electronics**.

## While you drive

With the updated 2.18.2 APK, connecting Android Auto starts the trip without a Maps route or a pending errand.
Once the phone checks your current trip-location permission with APX and starts following the trip, it posts a
short text notification: “Have a good trip. I’m following along from APX.” It does not speak the greeting, open the
microphone, start a call or save a chat. Android Auto controls how it displays message notifications; reading one
aloud is up to your car's notification settings and controls. The greeting is separate from errand offers and
replies go to your agent, not to an existing errand offer. Dismissing it leaves an existing offer and its answers intact. If notifications are blocked,
APX can retry the notice on a later connection update after you allow them.

If Android refuses to start tracking, the phone shows what still needs permission or that the trip has not
started, rather than calling it a trip in progress. The car's map and place searches reuse only a point from
your authorized trip; opening an errand does not read location separately when no trip is following you.

When a place for an errand is ahead of you, close enough, APX offers it once for that errand and that trip:

| Answer | What happens |
|---|---|
| **Go** | Google Maps takes you there. |
| **Add as a stop** | Tries to open the complete Maps route, keeping your destination and adding the place along the way. |
| **Another place** | APX looks for the next one for the same errand and never offers this one again on this trip. |
| **Later** | It waits a while (15 minutes or 3 km) and offers it again. |
| **Not this trip** | That errand waits until the next drive. |
| **No more this trip** | No more offers until the car connects again. |
| **Done** | The errand is closed. |

Adding a stop needs a known destination. APX hands that complete route to Maps on the phone, rather than replacing
it with a route ending at the errand. It waits for APX to confirm the current route, so a pending offer does not
restore an earlier destination. If that confirmation or the complete route is missing, APX does not open the old
route or turn this action into **Go**. If no app accepts the route, APX tells you it could not open it.
Maps and Android Auto control whether the route appears on the car's screen; check it while parked.

On the car, the APX app shows a map with the offers and your open errands beside it, each with a pin, its distance and its place, and a button to talk to your super-agent. An errand with no place yet looks for one where you are when you open it.

To see an offer's answers, open APX on the car's screen and tap the pending offer. Outside APX, Android Auto decides
how its message notifications appear. They use its reading and reply controls, not the offer's buttons.

Without opening APX, offers also arrive as messages that Android Auto can read aloud; answer by voice: "voy", "otro",
"después", "no", "ya está", "no me avises más". Anything else you say goes to your super-agent, and its answer is
read back to you.

With Android Auto connected, each new offer uses that message notification, not a second phone notification.
Without a connected car, the phone shows the offer with its action buttons. Pending offers stay available in APX.

While you drive, your super-agent answers briefly, and with **Answer with voice while I drive** its replies in your
chat start with a voice note.

## Places you use

Every answer teaches APX about the place: the ones you go to rank first next time, the ones you turn down rank lower.
**Settings › In the car › Places you use** lists them; mark one **Always this one** or **Never**, or forget it.

## Where the places come from

- **OpenStreetMap** (default): free, no key. Places are kept for a week so a drive costs few searches. Most shops
  in OpenStreetMap don't list their hours, so "open now" is often unknown.
- **Google**: add your own Google Maps Platform key (Places API) for better coverage, open now and ratings. Google
  asks for billing on your project even for free use; one person's errands fit the free monthly amounts, and you can
  cap the daily use in Google's console so nothing is ever charged.

Your position goes only to your APX: one point at a time while a trip lasts, never a history.

## On the phone's home screen

Add the **Errands on the way** widget from your launcher's widget list: it lists up to four errands near your way, each with its closest place and distance; tap one to open its route. Android Auto shows phone widgets once Google turns them on for your car.
