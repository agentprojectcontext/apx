package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class CarRoutesTest {
  private fun offer(stop: String?) = CarAlert(
    id = "offer-1", tripId = "trip-1", taskId = "task-1", errand = "Groceries", place = null,
    distanceLabel = "200 m", title = "Groceries", spoken = "A market is nearby",
    actions = listOf(CarActions.NAVIGATE, CarActions.ADD_STOP),
    navigateUrl = "https://www.google.com/maps/dir/?api=1&destination=10,20&travelmode=driving",
    addStopUrl = stop, answered = false,
  )

  @Test fun addingAStopWithoutTheOriginalDestinationNeverBecomesANewDestination() {
    assertNull(offer(null).urlFor(CarActions.ADD_STOP))
    assertNull(offer("").urlFor(CarActions.ADD_STOP))
    assertNotNull(offer(null).urlFor(CarActions.NAVIGATE))
  }

  @Test fun addingAStopPreservesTheFinalDestinationEvenWithACarSession() {
    val url = "https://www.google.com/maps/dir/?api=1&destination=30,40&waypoints=10,20&travelmode=driving"
    val opened = mutableListOf<String>()
    assertTrue(CarRoutes.open(
      CarActions.ADD_STOP, offer(url).urlFor(CarActions.ADD_STOP),
      car = { error("A single car target would discard the final destination") },
      maps = { opened.add(it); true },
    ))
    assertEquals(listOf(url), opened)
  }

  @Test fun aMissingStopRouteNeverFallsBackToTheSingleDestination() {
    assertFalse(CarRoutes.open(
      CarActions.ADD_STOP, offer(null).urlFor(CarActions.ADD_STOP),
      car = { error("Missing stop route must not replace the destination") },
      maps = { error("Missing stop route must not open a link") },
    ))
  }

  @Test fun goingNowUsesTheCarWhenAvailable() {
    var carCalls = 0
    assertTrue(CarRoutes.open(
      CarActions.NAVIGATE, offer(null).urlFor(CarActions.NAVIGATE),
      car = { carCalls++; true }, maps = { error("Car accepted the route") },
    ))
    assertEquals(1, carCalls)
  }

  @Test fun goingNowUsesThePhoneLinkWithoutACar() {
    val url = offer(null).urlFor(CarActions.NAVIGATE)
    val opened = mutableListOf<String>()
    assertTrue(CarRoutes.open(CarActions.NAVIGATE, url, car = { false }, maps = { opened.add(it); true }))
    assertEquals(listOf(url), opened)
  }

  @Test fun anUnopenedStopRouteIsNotRetriedAsANewDestination() {
    assertFalse(CarRoutes.open(
      CarActions.ADD_STOP, "https://www.google.com/maps/dir/?api=1&destination=30,40&waypoints=10,20",
      car = { error("A failed stop must not become a new destination") }, maps = { false },
    ))
  }

  @Test fun nonNavigationAnswersNeverOpenARoute() {
    assertFalse(CarRoutes.open(
      CarActions.SKIP, offer(null).navigateUrl,
      car = { error("Skip must not open the car") }, maps = { error("Skip must not open Maps") },
    ))
  }
}
