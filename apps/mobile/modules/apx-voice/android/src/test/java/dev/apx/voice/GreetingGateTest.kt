package dev.apx.voice

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class GreetingGateTest {
  @Test fun lateResponseCannotRecreateForgottenCache() {
    val gate = GreetingGate()
    var cache: String? = "old"
    val pending = gate.ticket()
    gate.invalidate { cache = null }
    assertNull(gate.current(pending) { cache = "late"; true })
    assertNull(cache)
  }

  @Test fun oldResponseCannotReplaceNewBindingOrDeleteItsGreeting() {
    val gate = GreetingGate()
    val old = gate.ticket()
    var cache: String? = null
    gate.invalidate { cache = null }
    val fresh = gate.ticket()
    assertEquals(true, gate.current(fresh) { cache = "new"; true })
    assertNull(gate.current(old) { cache = "old"; true })
    assertNull(gate.current(old) { cache = null; false })
    assertEquals("new", cache)
  }

  @Test fun readAfterUnlinkCannotReturnPreviouslyDownloadedGreeting() {
    val gate = GreetingGate()
    val read = gate.ticket()
    gate.invalidate {}
    var loaded = false
    assertNull(gate.current(read) { loaded = true; "old" })
    assertFalse(loaded)
  }

  @Test fun unlinkAndPublicationAreSerialized() {
    val gate = GreetingGate()
    val ticket = gate.ticket()
    val publishing = CountDownLatch(1)
    val release = CountDownLatch(1)
    val pool = Executors.newFixedThreadPool(2)
    var cache: String? = null
    try {
      val publish = pool.submit {
        gate.current(ticket) {
          publishing.countDown()
          check(release.await(5, TimeUnit.SECONDS))
          cache = "published"
        }
      }
      assertTrue(publishing.await(5, TimeUnit.SECONDS))
      val forget = pool.submit { gate.invalidate { cache = null } }
      release.countDown()
      publish.get(5, TimeUnit.SECONDS)
      forget.get(5, TimeUnit.SECONDS)
      assertNull(cache)
      assertNull(gate.current(ticket) { "stale" })
    } finally {
      release.countDown()
      pool.shutdownNow()
      assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS))
    }
  }
}
