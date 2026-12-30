package dev.apx.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionNoticeTest {
  @Test fun reconfiguringDoesNotBringBackADismissedNoticeButANewServiceMustPost() {
    val tray = mutableListOf<String>()
    fun service() = ConnectionNotice { tray.add("connection") }
    val active = service()
    assertTrue(active.ensure())
    assertEquals(listOf("connection"), tray)
    tray.clear()
    assertTrue(active.ensure())
    assertTrue(tray.isEmpty())
    assertTrue(service().ensure())
    assertEquals(listOf("connection"), tray)
  }

  @Test fun aFailedPromotionNeverCountsAsForeground() {
    var allowed = false
    val active = ConnectionNotice { allowed }
    assertFalse(active.ensure())
    allowed = true
    assertTrue(active.ensure())
  }
}
