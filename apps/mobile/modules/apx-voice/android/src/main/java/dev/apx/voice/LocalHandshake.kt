package dev.apx.voice

import java.io.IOException
import java.net.InetSocketAddress
import java.net.Proxy
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.Handshake
import okhttp3.Protocol

/** A handshake with the local address that fails or hangs ends its call and rests the route: the next one goes the usual way. */
internal class LocalHandshake(
  private val routes: LanRoutes,
  /** Runs it after that many milliseconds; what it returns takes it back. */
  private val after: (Long, () -> Unit) -> () -> Unit,
) : EventListener() {
  private var local = false
  @Volatile private var late = false
  private var stopTimer: (() -> Unit)? = null

  override fun connectStart(call: Call, inetSocketAddress: InetSocketAddress, proxy: Proxy) {
    local = inetSocketAddress.address != null && inetSocketAddress.address == routes.ip(call.request().url.host)
  }

  override fun secureConnectStart(call: Call) {
    if (!local) return
    stopTimer = after(LanRoutes.HANDSHAKE_MS.toLong()) { late = true; call.cancel() }
  }

  override fun secureConnectEnd(call: Call, handshake: Handshake?) = settle()

  override fun connectFailed(call: Call, inetSocketAddress: InetSocketAddress, proxy: Proxy, protocol: Protocol?, ioe: IOException) {
    val shaking = stopTimer != null
    settle()
    // A call its own caller dropped says nothing about the route.
    if (shaking && (late || !call.isCanceled())) routes.rest(call.request().url.host)
  }

  private fun settle() {
    stopTimer?.invoke()
    stopTimer = null
  }
}
