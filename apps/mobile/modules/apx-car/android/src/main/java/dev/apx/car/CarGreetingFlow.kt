package dev.apx.car

/** A connection greeting is audio only: it never starts a call or persists a conversation. */
class CarGreetingFlow(
  private val claimedTrip: () -> String,
  private val claim: (String) -> Unit,
  private val play: () -> Unit,
  private val stop: () -> Unit,
) {
  fun update(active: Boolean, tripId: String, connected: Boolean, disconnected: Boolean = false, audioReady: Boolean = true) {
    if (disconnected) claim("")
    if (!active || tripId.isEmpty() || !connected || !audioReady) {
      stop()
      return
    }
    if (claimedTrip() == tripId) return
    // Claim before starting asynchronous audio, so source updates cannot queue a second greeting.
    claim(tripId)
    play()
  }
}
