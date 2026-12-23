package dev.apx.voice

import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

internal enum class LanAnswer { CORE, UNREACHABLE, NOT_CORE }

/**
 * The local address each paired core said it has. One that answers but not as the core rests for a while, and the
 * usual route is taken. It is not erased: a phone without the VPN could never learn it again.
 */
internal class LanRoutes(
  private val read: (String) -> String?,
  private val write: (String, String?) -> Unit,
  private val now: () -> Long,
) {
  private val resting = ConcurrentHashMap<String, Long>()
  private val given = ConcurrentHashMap<String, MutableSet<InetAddress>>()

  fun ip(host: String): InetAddress? = if ((resting[host] ?: 0L) > now()) null else privateIp(read(host))

  /** Whether a lookup of that host was answered with this address, as its local one: also while it rests. */
  fun isLocal(host: String, address: InetAddress?): Boolean = given[host]?.contains(address) == true

  fun learn(host: String, value: String?) {
    val lan = privateIp(value)?.hostAddress
    if (read(host) == lan) return
    write(host, lan)
    resting.remove(host)
  }

  fun rest(host: String) {
    resting[host] = now() + REST_MS
  }

  /** The core's local address, when the core itself answers there. */
  fun answering(host: String, ask: (InetAddress) -> LanAnswer): InetAddress? {
    val ip = ip(host) ?: return null
    return when (ask(ip)) {
      LanAnswer.CORE -> InetAddress.getByAddress(host, ip.address).also {
        given.getOrPut(host) { ConcurrentHashMap.newKeySet() }.add(it)
      }
      LanAnswer.UNREACHABLE -> null
      LanAnswer.NOT_CORE -> null.also { rest(host) }
    }
  }

  companion object {
    const val PORT = 17443
    const val CONNECT_MS = 1200
    const val HANDSHAKE_MS = 2500
    const val REST_MS = 60_000L

    fun privateIp(value: String?): InetAddress? {
      if (value == null || !Regex("[0-9]{1,3}(\\.[0-9]{1,3}){3}").matches(value)) return null
      val bytes = value.split('.').map { it.toInt().takeIf { n -> n <= 255 }?.toByte() ?: return null }
      return InetAddress.getByAddress(bytes.toByteArray()).takeIf { it.isSiteLocalAddress }
    }

    /** Who answers there, in time: an open port alone says nothing, only `host`'s own certificate does. */
    fun ask(host: String, at: InetSocketAddress, tls: SSLSocketFactory, handshakeMs: Int = HANDSHAKE_MS): LanAnswer =
      Socket().use { raw ->
        try {
          raw.connect(at, CONNECT_MS)
        } catch (_: IOException) {
          return LanAnswer.UNREACHABLE
        }
        try {
          raw.soTimeout = handshakeMs
          (tls.createSocket(raw, host, at.port, true) as SSLSocket).use { socket ->
            socket.soTimeout = handshakeMs
            socket.sslParameters = socket.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
            socket.startHandshake()
          }
          LanAnswer.CORE
        } catch (_: IOException) {
          LanAnswer.NOT_CORE
        }
      }
  }
}
