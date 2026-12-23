package dev.apx.voice

import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import okio.Timeout
import org.junit.Assert.*
import org.junit.Test

class LocalHandshakeTest {
  private val host = "core.example.ts.net"
  private val lan = "192.168.1.20"
  private val saved = mutableMapOf<String, String?>()
  private val routes = LanRoutes({ saved[it] }, { h, ip -> saved[h] = ip }, { 0L }).apply { learn(host, lan) }
  /** The timer still waiting, run by hand. */
  private var pending: Pair<Long, () -> Unit>? = null
  private val listener = LocalHandshake(routes) { ms, run ->
    pending = ms to run
    val stop: () -> Unit = { pending = null }
    stop
  }
  private val call = FakeCall("https://$host/rpc/threads.list")

  init {
    assertNotNull(routes.answering(host) { LanAnswer.CORE })
  }

  @Test fun aHandshakeThatHangsEndsItsCallAndRestsTheRoute() {
    shake()
    assertEquals(LanRoutes.HANDSHAKE_MS.toLong(), pending?.first)
    assertFalse(call.isCanceled())
    pending!!.second()
    assertTrue(call.isCanceled())
    fail()
    assertNull("resting", routes.ip(host))
  }

  @Test fun aHandshakeThatFailsRestsTheRoute() {
    shake()
    fail()
    assertNull("no timer left", pending)
    assertNull("resting", routes.ip(host))
  }

  @Test fun aCallItsCallerDroppedSaysNothingAboutTheRoute() {
    shake()
    call.cancel()
    fail()
    assertNull("no timer left", pending)
    assertNotNull(routes.ip(host))
  }

  @Test fun aHandshakeInTimeLeavesNoTimerAndALaterFailureIsNotTheRoutes() {
    shake()
    listener.secureConnectEnd(call, null)
    assertNull(pending)
    fail()
    assertNotNull(routes.ip(host))
    assertFalse(call.isCanceled())
  }

  @Test fun aConnectionToTheLocalAddressIsTimedAlsoWhenAnotherOneRestedTheRoute() {
    routes.rest(host)
    shake()
    assertNotNull(pending)
  }

  @Test fun theUsualRouteIsNotTimed() {
    shake("100.64.0.7")
    assertNull(pending)
    fail("100.64.0.7")
    assertNotNull(routes.ip(host))
  }

  private fun at(ip: String) = InetSocketAddress(InetAddress.getByAddress(host, InetAddress.getByName(ip).address), 443)
  private fun shake(ip: String = lan) {
    listener.connectStart(call, at(ip), Proxy.NO_PROXY)
    listener.secureConnectStart(call)
  }
  private fun fail(ip: String = lan) = listener.connectFailed(call, at(ip), Proxy.NO_PROXY, null, IOException("closed"))

  private class FakeCall(private val url: String) : Call {
    private var canceled = false
    override fun request() = Request.Builder().url(url).build()
    override fun cancel() { canceled = true }
    override fun isCanceled() = canceled
    override fun isExecuted() = true
    override fun timeout(): Timeout = Timeout.NONE
    override fun execute(): Response = throw UnsupportedOperationException()
    override fun enqueue(responseCallback: Callback) = throw UnsupportedOperationException()
    override fun clone(): Call = FakeCall(url)
  }
}
