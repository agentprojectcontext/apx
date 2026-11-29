package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class GreetingReadinessTest {
  @Test fun skipsDownloadableAndNetworkVoicesInFavorOfInstalledLocalVoice() {
    assertEquals(3, selectGreetingVoice("es", listOf(
      GreetingVoice("es", false, false), GreetingVoice("es", true, true),
      GreetingVoice("en", false, true), GreetingVoice("es", false, true),
    )))
    assertNull(selectGreetingVoice("es", listOf(GreetingVoice("es", false, false))))
    assertNull(selectGreetingVoice("es", emptyList()))
  }

  @Test fun waitsForForegroundWithoutConsumingConnectionGreeting() {
    var claim = ""
    var plays = 0
    val flow = CarGreetingFlow({ claim }, { claim = it }, { plays++ }, {})
    repeat(3) { flow.update(true, "trip", true, audioReady = false) }
    assertEquals("", claim)
    assertEquals(0, plays)
    flow.update(true, "trip", true, audioReady = true)
    flow.update(true, "trip", true, audioReady = true)
    assertEquals("trip", claim)
    assertEquals(1, plays)
  }

  @Test fun listenerLossStopsPendingAudioAndReconstructionCanGreetAgain() {
    var claim = ""
    val events = mutableListOf<String>()
    val flow = CarGreetingFlow({ claim }, { claim = it }, { events.add("play") }, { events.add("stop") })
    var sources = TripSources(auto = true, carLink = true, maps = true, test = true)
    flow.update(true, "trip", sources.car)
    sources = sources.withoutListener()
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

  @Test fun losingListenerPreservesIndependentCarAppConnection() {
    val sources = TripSources(auto = true, carLink = true, maps = true, carApp = true).withoutListener()
    assertTrue(sources.car)
    assertTrue(sources.carApp)
    assertFalse(sources.auto)
    assertFalse(sources.carLink)
    assertEquals(TripSources.Change.Keep, sources.decide(true))
    assertEquals(TripSources.Change.End, sources.copy(carApp = false).decide(true))
  }

  @Test fun disconnectBeforeForegroundCannotQueueAGreeting() {
    var claim = ""
    var plays = 0
    val flow = CarGreetingFlow({ claim }, { claim = it }, { plays++ }, {})
    flow.update(true, "trip", true, audioReady = false)
    flow.update(true, "trip", false, disconnected = true, audioReady = false)
    flow.update(true, "trip", false, audioReady = true)
    assertEquals("", claim)
    assertEquals(0, plays)
  }
}
