package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class GreetingReadinessTest {
  @Test fun waitsForAuthorizedTrackingWithoutConsumingConnectionNotice() {
    var claim = ""
    var plays = 0
    val flow = CarGreetingFlow({ claim }, { claim = it }, { plays++; true }, {})
    repeat(3) { flow.update(true, "trip", true, trackingReady = false) }
    assertEquals("", claim)
    assertEquals(0, plays)
    flow.update(true, "trip", true, trackingReady = true)
    flow.update(true, "trip", true, trackingReady = true)
    assertEquals("trip", claim)
    assertEquals(1, plays)
  }

  @Test fun listenerLossStopsPendingAudioAndReconstructionCanGreetAgain() {
    var claim = ""
    val events = mutableListOf<String>()
    val flow = CarGreetingFlow({ claim }, { claim = it }, { events.add("play") }, { events.add("stop") })
    var sources = TripSources(auto = true, carLink = true, maps = true, test = true)
    flow.update(true, "trip", sources.car)
    sources = sources.withoutListener().projection(false)
    assertFalse(sources.car)
    assertFalse(sources.maps)
    assertEquals(TripSources.Change.Keep, sources.decide(true))
    flow.update(true, "trip", sources.car, disconnected = true)
    assertEquals(listOf("play", "stop"), events)
    flow.update(true, "trip", sources.car)
    sources = sources.copy(carLink = true)
    flow.update(true, "trip", sources.car)
    assertEquals(listOf("play", "stop", "stop", "play"), events)
  }

  @Test fun losingNotificationsDoesNotInvalidateAnIndependentlyObservedProjection() {
    val sources = TripSources(auto = true, carLink = true, maps = true).withoutListener()
    assertTrue(sources.car)
    assertFalse(sources.auto)
    assertTrue(sources.carLink)
    assertEquals(TripSources.Change.Keep, sources.decide(true))
    assertEquals(TripSources.Change.End, sources.projection(false).decide(true))
  }

  @Test fun disconnectBeforeForegroundCannotQueueAGreeting() {
    var claim = ""
    var plays = 0
    val flow = CarGreetingFlow({ claim }, { claim = it }, { plays++; true }, {})
    flow.update(true, "trip", true, trackingReady = false)
    flow.update(true, "trip", false, disconnected = true, trackingReady = false)
    flow.update(true, "trip", false, trackingReady = true)
    assertEquals("", claim)
    assertEquals(0, plays)
  }
}
