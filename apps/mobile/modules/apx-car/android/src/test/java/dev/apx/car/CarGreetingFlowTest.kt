package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class CarGreetingFlowTest {
  private class Phone(var saved: String = "") {
    val events = mutableListOf<String>()
    val flow = CarGreetingFlow({ saved }, { saved = it }, { events.add("play:$saved") }, { events.add("stop") })
    fun connect(trip: String = "trip-a") = flow.update(true, trip, true)
  }

  @Test fun rejectedNotificationCanRetryAfterPermissionIsGranted() {
    var saved = ""
    var allowed = false
    var attempts = 0
    val flow = CarGreetingFlow({ saved }, { saved = it }, { attempts++; allowed }, {})
    flow.update(true, "trip-a", true)
    assertEquals("", saved)
    allowed = true
    flow.update(true, "trip-a", true)
    flow.update(true, "trip-a", true)
    assertEquals("trip-a", saved)
    assertEquals(2, attempts)
  }

  @Test fun postingExceptionReleasesClaimForRetry() {
    var saved = ""
    val flow = CarGreetingFlow({ saved }, { saved = it }, { throw IllegalStateException("posting failed") }, {})
    try {
      flow.update(true, "trip-a", true)
      fail("expected posting failure")
    } catch (_: IllegalStateException) {
      assertEquals("", saved)
    }
    val restored = CarGreetingFlow({ saved }, { saved = it }, { true }, {})
    restored.update(true, "trip-a", true)
    assertEquals("trip-a", saved)
  }

  @Test fun carConnectionGreetsWithoutNavigationOrAnErrand() {
    val phone = Phone()
    phone.connect()
    assertEquals(listOf("play:trip-a"), phone.events)
    assertEquals("trip-a", phone.saved)
  }

  @Test fun multipleConnectionSignalsAndResumeDoNotReplay() {
    val phone = Phone()
    repeat(4) { phone.connect() }
    assertEquals(listOf("play:trip-a"), phone.events)
  }

  @Test fun restoringAnExistingTripDoesNotReplay() {
    val phone = Phone("trip-a")
    phone.connect()
    assertTrue(phone.events.isEmpty())
  }

  @Test fun navigationAndManualTripsAloneDoNotGreet() {
    val phone = Phone()
    phone.flow.update(true, "trip-a", false)
    assertEquals(listOf("stop"), phone.events)
    assertEquals("", phone.saved)
  }

  @Test fun disconnectedCarStopsAudioAndAllowsReconnectingWhileMapsKeepsTrip() {
    val phone = Phone()
    phone.connect()
    phone.flow.update(true, "trip-a", false, disconnected = true)
    phone.connect()
    assertEquals(listOf("play:trip-a", "stop", "play:trip-a"), phone.events)
  }

  @Test fun aNewTripGreetsEvenWithAClaimFromAnOlderTrip() {
    val phone = Phone("trip-a")
    phone.connect("trip-b")
    assertEquals(listOf("play:trip-b"), phone.events)
  }

  @Test fun disabledUnpairedOrEndedTripsCannotStartAudio() {
    val phone = Phone()
    phone.flow.update(false, "trip-a", true)
    phone.flow.update(true, "", true)
    assertEquals(listOf("stop", "stop"), phone.events)
    assertEquals("", phone.saved)
  }

  @Test fun disablingDuringGreetingStopsItWithoutReplayingOnResume() {
    val phone = Phone()
    phone.connect()
    phone.flow.update(false, "trip-a", true)
    phone.connect()
    assertEquals(listOf("play:trip-a", "stop"), phone.events)
  }

  @Test fun claimPrecedesAudioEvenWithAReentrantConnectionUpdate() {
    var saved = ""
    var plays = 0
    lateinit var flow: CarGreetingFlow
    flow = CarGreetingFlow({ saved }, { saved = it }, { plays++; flow.update(true, "trip-a", true); true }, {})
    flow.update(true, "trip-a", true)
    assertEquals(1, plays)
    assertEquals("trip-a", saved)
  }
}
