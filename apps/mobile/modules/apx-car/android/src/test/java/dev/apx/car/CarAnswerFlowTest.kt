package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class CarAnswerFlowTest {
  private val oldRoute = "https://www.google.com/maps/dir/?api=1&destination=30,40&waypoints=10,20"
  private val newRoute = "https://www.google.com/maps/dir/?api=1&destination=50,60&waypoints=10,20"
  private fun offer(route: String?) = CarAlert(
    id = "offer-1", tripId = "trip-1", taskId = "task-1", errand = "Groceries", place = null,
    distanceLabel = "200 m", title = "Groceries", spoken = "A market is nearby",
    actions = listOf(CarActions.NAVIGATE, CarActions.ADD_STOP), navigateUrl = "https://www.google.com/maps/dir/?api=1&destination=10,20",
    addStopUrl = route, answered = false,
  )

  @Test fun anAnswerWaitsForTheRecalculatedDestination() {
    var complete: ((CarAlert?) -> Unit)? = null
    val opened = mutableListOf<String?>()
    val outcomes = mutableListOf<CarAnswerOutcome>()
    CarAnswerFlow.answer(offer(oldRoute), CarActions.ADD_STOP,
      record = { complete = it }, open = { opened.add(it.addStopUrl); true }, done = { outcomes.add(it) })
    assertTrue("No route may open while the answer is pending", opened.isEmpty())
    assertTrue(outcomes.isEmpty())
    complete!!(offer(newRoute))
    assertEquals(listOf(newRoute), opened)
    assertEquals(listOf(CarAnswerOutcome.RECORDED), outcomes)
  }

  @Test fun aDestinationChangeUsesTheReturnedOfferNotTheNotificationSnapshot() {
    val opened = mutableListOf<String?>()
    CarAnswerFlow.answer(offer(oldRoute), CarActions.ADD_STOP,
      record = { it(offer(newRoute)) }, open = { opened.add(it.addStopUrl); true }, done = {})
    assertEquals(listOf(newRoute), opened)
  }

  @Test fun aRefusedIntentIsNotAnnouncedAsOpening() {
    var outcome: CarAnswerOutcome? = null
    CarAnswerFlow.answer(offer(oldRoute), CarActions.ADD_STOP,
      record = { it(offer(newRoute)) }, open = { false }, done = { outcome = it })
    assertEquals(CarAnswerOutcome.ROUTE_FAILED, outcome)
  }

  @Test fun aMissingUpdatedRouteIsNotAnnouncedAsOpening() {
    var outcome: CarAnswerOutcome? = null
    CarAnswerFlow.answer(offer(oldRoute), CarActions.ADD_STOP,
      record = { it(offer(null)) }, open = { latest ->
        CarRoutes.open(CarActions.ADD_STOP, latest.urlFor(CarActions.ADD_STOP),
          car = { error("Adding a stop must never use a single target") }, maps = { error("No route returned") })
      }, done = { outcome = it })
    assertEquals(CarAnswerOutcome.ROUTE_FAILED, outcome)
  }

  @Test fun aFailedAnswerNeverRestoresAnOldStopDestination() {
    var outcome: CarAnswerOutcome? = null
    CarAnswerFlow.answer(offer(oldRoute), CarActions.ADD_STOP,
      record = { it(null) }, open = { error("Cannot trust the cached stop route after a failed answer") }, done = { outcome = it })
    assertEquals(CarAnswerOutcome.NOT_RECORDED, outcome)
  }

  @Test fun anUnrelatedResponseCannotOpenTheCachedStop() {
    var outcome: CarAnswerOutcome? = null
    CarAnswerFlow.answer(offer(oldRoute), CarActions.ADD_STOP,
      record = { it(offer(newRoute).copy(id = "offer-2")) }, open = { error("Wrong offer") }, done = { outcome = it })
    assertEquals(CarAnswerOutcome.NOT_RECORDED, outcome)
  }

  @Test fun goingToTheShownPlaceStillWorksWhenRecordingFails() {
    val opened = mutableListOf<String>()
    var outcome: CarAnswerOutcome? = null
    val shown = offer(oldRoute)
    CarAnswerFlow.answer(shown, CarActions.NAVIGATE,
      record = { it(null) }, open = { opened.add(it.navigateUrl); true }, done = { outcome = it })
    assertEquals(listOf(shown.navigateUrl), opened)
    assertEquals(CarAnswerOutcome.NOT_RECORDED, outcome)
  }

  @Test fun aNonNavigationAnswerOnlyAcknowledgesTheRecording() {
    var outcome: CarAnswerOutcome? = null
    CarAnswerFlow.answer(offer(oldRoute), CarActions.SKIP,
      record = { it(offer(null)) }, open = { error("Skip cannot open navigation") }, done = { outcome = it })
    assertEquals(CarAnswerOutcome.RECORDED, outcome)
  }
}
