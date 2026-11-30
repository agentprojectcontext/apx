package dev.apx.car

import org.junit.Assert.*
import org.junit.Test

class TripPointTest {
  private val point = TripPoint("trip", "consent", "position")
  @Test fun currentAuthorizedTripCanUseItsPoint() {
    assertEquals("position", point.read(true, true, "trip", "consent"))
  }
  @Test fun disabledOrStoppedTrackingCannotExposeAPoint() {
    assertNull(point.read(false, true, "trip", "consent"))
    assertNull(point.read(true, false, "trip", "consent"))
  }
  @Test fun revokedConsentCannotReuseTheOldPoint() {
    assertNull(point.read(true, true, "trip", "new-consent"))
  }
  @Test fun endedOrReplacedTripCannotReuseTheOldPoint() {
    assertNull(point.read(true, true, "", "consent"))
    assertNull(point.read(true, true, "other-trip", "consent"))
  }
}
