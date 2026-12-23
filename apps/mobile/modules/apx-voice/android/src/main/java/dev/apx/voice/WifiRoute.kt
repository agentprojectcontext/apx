package dev.apx.voice

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.network.OkHttpClientProvider
import com.facebook.react.modules.websocket.WebSocketModule
import java.io.IOException
import java.net.*
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import javax.net.ssl.SSLSocketFactory
import okhttp3.Call
import okhttp3.Dns
import okhttp3.EventListener
import okhttp3.Protocol

// Keep the paired HTTPS name for SNI and certificate validation. Only TCP routing changes.
internal object WifiRoute {
  private val tailName = Regex("[a-z0-9-]+\\.[a-z0-9-]+\\.ts\\.net")
  private val timers = Executors.newSingleThreadScheduledExecutor { Thread(it, "apx-lan").apply { isDaemon = true } }

  /** A handshake with the local address that fails or hangs ends its call and rests the route: the next one goes the usual way. */
  private class LocalHandshake(private val routes: LanRoutes) : EventListener() {
    private var local = false
    @Volatile private var late = false
    private var timer: ScheduledFuture<*>? = null
    override fun connectStart(call: Call, inetSocketAddress: InetSocketAddress, proxy: Proxy) {
      local = inetSocketAddress.address != null && inetSocketAddress.address == routes.ip(call.request().url.host)
    }
    override fun secureConnectStart(call: Call) {
      if (!local) return
      timer = timers.schedule({ late = true; call.cancel() }, LanRoutes.HANDSHAKE_MS.toLong(), TimeUnit.MILLISECONDS)
    }
    override fun secureConnectEnd(call: Call, handshake: okhttp3.Handshake?) = settle()
    override fun connectFailed(call: Call, inetSocketAddress: InetSocketAddress, proxy: Proxy, protocol: Protocol?, ioe: IOException) {
      val shaking = timer != null
      settle()
      // A call its own caller dropped says nothing about the route.
      if (shaking && (late || !call.isCanceled())) routes.rest(call.request().url.host)
    }
    private fun settle() {
      timer?.cancel(false)
      timer = null
    }
  }

  fun install(context: Context) {
    val prefs = context.getSharedPreferences("apx.lan", Context.MODE_PRIVATE)
    val routes = LanRoutes(
      { prefs.getString(it, null) },
      { host, ip -> prefs.edit().putString(host, ip).apply() },
      SystemClock::elapsedRealtime,
    )
    val tls = SSLSocketFactory.getDefault() as SSLSocketFactory
    val cm = context.getSystemService(ConnectivityManager::class.java) ?: return
    fun wifi(ip: InetAddress) = cm.allNetworks.firstOrNull { net ->
      val caps = cm.getNetworkCapabilities(net)
      caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) &&
        cm.getLinkProperties(net)?.routes?.any { !it.hasGateway() && !it.isDefaultRoute && it.matches(ip) } == true
    }
    val dns = object : Dns {
      override fun lookup(hostname: String): List<InetAddress> {
        if (!tailName.matches(hostname)) return Dns.SYSTEM.lookup(hostname)
        val ip = routes.ip(hostname) ?: return Dns.SYSTEM.lookup(hostname)
        // Away from that network the address says nothing: it is kept for when the phone is back.
        if (wifi(ip) == null) return Dns.SYSTEM.lookup(hostname)
        val local = routes.answering(hostname) {
          LanRoutes.ask(hostname, InetSocketAddress(it, LanRoutes.PORT), tls)
        }
        return if (local != null) listOf(local) else Dns.SYSTEM.lookup(hostname)
      }
    }
    val sockets = object : SocketFactory() {
      override fun createSocket() = object : Socket() {
        override fun connect(endpoint: SocketAddress, timeout: Int) {
          if (endpoint is InetSocketAddress && endpoint.port == 443 && tailName.matches(endpoint.hostString) &&
              endpoint.address != null && endpoint.address == routes.ip(endpoint.hostString)) {
            if (wifi(endpoint.address) == null) throw ConnectException("Wi-Fi unavailable")
            super.connect(InetSocketAddress(endpoint.address, LanRoutes.PORT),
              if (timeout > 0) minOf(timeout, LanRoutes.CONNECT_MS) else LanRoutes.CONNECT_MS)
          } else super.connect(endpoint, timeout)
        }
      }
      override fun createSocket(h: String, p: Int) = Socket(h,p)
      override fun createSocket(h: InetAddress, p: Int) = Socket(h,p)
      override fun createSocket(h: String, p: Int, a: InetAddress, b: Int) = Socket(h,p,a,b)
      override fun createSocket(h: InetAddress, p: Int, a: InetAddress, b: Int) = Socket(h,p,a,b)
    }
    val builder = CustomClientBuilder { b ->
      b.dns(dns).socketFactory(sockets).eventListenerFactory { LocalHandshake(routes) }.addNetworkInterceptor { chain ->
        val req = chain.request()
        val url = req.url
        val response = chain.proceed(req)
        if (url.isHttps && url.port == 443 && tailName.matches(url.host) && url.encodedPath.startsWith("/rpc/") &&
            req.header("Authorization")?.startsWith("Bearer apxd_") == true && response.isSuccessful) {
          routes.learn(url.host, response.header("X-APX-LAN"))
        }
        response
      }
    }
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder().also { builder.apply(it) }.build()
    }
    NetworkingModule.setCustomClientBuilder(builder)
    WebSocketModule.setCustomClientBuilder(builder)
  }
}
