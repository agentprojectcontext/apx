package dev.apx.car

/** A connection notice never starts a call or persists a conversation. */
class CarGreetingFlow(
  private val claimedTrip: () -> String,
  private val claim: (String) -> Unit,
  private val play: () -> Boolean,
  private val stop: () -> Unit,
) {
  fun update(active: Boolean, tripId: String, connected: Boolean, disconnected: Boolean = false, trackingReady: Boolean = true) {
    if (disconnected) claim("")
    if (!active || tripId.isEmpty() || !connected || !trackingReady) {
      stop()
      return
    }
    if (claimedTrip() == tripId) return
    // Claim before posting, so repeated connection signals cannot duplicate the notice.
    claim(tripId)
    try {
      if (!play() && claimedTrip() == tripId) claim("")
    } catch (error: RuntimeException) {
      if (claimedTrip() == tripId) claim("")
      throw error
    }
  }
}
