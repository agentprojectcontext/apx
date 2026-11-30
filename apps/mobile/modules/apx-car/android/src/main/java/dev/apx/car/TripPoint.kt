package dev.apx.car

/** Cached only by the authorized trip listener; a new trip or consent cannot reuse it. */
class TripPoint<T>(private val trip: String, private val revision: String, private val value: T) {
  fun read(active: Boolean, tracking: Boolean, currentTrip: String, currentRevision: String): T? =
    if (active && tracking && trip.isNotEmpty() && trip == currentTrip && revision == currentRevision) value else null
}
