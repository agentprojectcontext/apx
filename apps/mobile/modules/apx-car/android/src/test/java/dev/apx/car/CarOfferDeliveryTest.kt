package dev.apx.car

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class CarOfferDeliveryTest {
  private val phone = mutableListOf<String>()
  private val conversation = mutableListOf<String>()
  private val canceled = mutableListOf<String>()

  private fun offer(id: String, answered: Boolean = false) = CarAlert(
    id = id, tripId = "trip", taskId = "task-$id", errand = "Acme errand $id", place = null, distanceLabel = "200 m",
    title = "Acme errand $id", spoken = "Acme errand $id", actions = listOf("navigate", "later"),
    navigateUrl = "", addStopUrl = null, answered = answered,
  )

  private fun deliver(carConnected: Boolean, vararg alerts: CarAlert) = CarOfferDelivery.deliver(
    alerts.toList(), carConnected,
    phone = { phone += it.id },
    conversation = { conversation += it.id },
    cancelPhone = { canceled += it.id },
  )

  @After fun clear() = CarAlertStore.clear()

  @Test fun aConnectedCarPublishesOnlyOneConversationAndKeepsTheOfferActions() {
    deliver(true, offer("a"))
    assertEquals(emptyList<String>(), phone)
    assertEquals(listOf("a"), conversation)
    assertEquals(listOf("navigate", "later"), CarAlertStore.get("a")?.actions)
  }

  @Test fun withoutACarTheOfferUsesOnlyThePhoneActionCard() {
    deliver(false, offer("a"))
    assertEquals(listOf("a"), phone)
    assertEquals(emptyList<String>(), conversation)
    assertEquals(emptyList<String>(), canceled)
  }

  @Test fun aRepeatedOfferIsNotAnnouncedTwiceAndAnsweredOffersAreIgnored() {
    deliver(true, offer("a"), offer("done", answered = true))
    deliver(true, offer("a"))
    assertEquals(listOf("a"), conversation)
    assertEquals(emptyList<String>(), phone)
    assertEquals(listOf("a"), CarAlertStore.all().map { it.id })
  }

  @Test fun aNewCarOfferRemovesOldPhoneCardsWithoutLosingPendingOffers() {
    deliver(false, offer("a"))
    deliver(true, offer("b"))
    assertEquals(setOf("a", "b"), canceled.toSet())
    assertEquals(listOf("b"), conversation)
    assertEquals(listOf("b", "a"), CarAlertStore.all().map { it.id })
  }
}
