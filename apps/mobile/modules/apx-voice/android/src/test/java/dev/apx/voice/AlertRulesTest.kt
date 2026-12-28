package dev.apx.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertRulesTest {
  @Test fun whichNoticesSound() {
    assertTrue(AlertRules.sounds("run", "all"))
    assertTrue(AlertRules.sounds("input", "requests"))
    assertFalse(AlertRules.sounds("run", "requests"))
    assertTrue(AlertRules.sounds("run", "messages"))
    assertFalse(AlertRules.sounds("input", "messages"))
    assertFalse(AlertRules.sounds("input", "off"))
  }

  @Test fun quietHoursMayCrossMidnight() {
    assertTrue(AlertRules.quiet("23:00", "08:00", 30))
    assertTrue(AlertRules.quiet("23:00", "08:00", 23 * 60))
    assertFalse(AlertRules.quiet("23:00", "08:00", 8 * 60))
    assertTrue(AlertRules.quiet("13:00", "15:00", 14 * 60))
    assertFalse(AlertRules.quiet("", "", 14 * 60))
    assertFalse(AlertRules.quiet(null, "08:00", 14 * 60))
  }

  @Test fun triesLessOftenEachTimeUpToFiveMinutes() {
    assertEquals(2_000L, AlertRules.retryMs(0))
    assertEquals(8_000L, AlertRules.retryMs(2))
    assertEquals(300_000L, AlertRules.retryMs(50))
  }
}
