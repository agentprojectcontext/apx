package dev.apx.voice

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.network.OkHttpClientProvider
import com.facebook.react.modules.websocket.WebSocketModule
import java.net.*
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import javax.net.ssl.SSLSocketFactory
import okhttp3.Dns
import okhttp3.OkHttpClient

// Keep the paired HTTPS name for SNI and certificate validation. Only TCP routing changes.
internal object WifiRoute {
  private val tailName = Regex("[a-z0-9-]+\\.[a-z0-9-]+\\.ts\\.net")
  private val timers = Executors.newSingleThreadScheduledExecutor { Thread(it, "apx-lan").apply { isDaemon = true } }

  private fun after(ms: Long, run: () -> Unit): () -> Unit {
    val timer = timers.schedule(run, ms, TimeUnit.MILLISECONDS)
    return { timer.cancel(false) }
  }

  @Volatile private var route: ((OkHttpClient.Builder) -> Unit)? = null

  /** A client that reaches the core as the app's own calls do: straight over the home Wi-Fi when it can. */
  fun client(context: Context, base: OkHttpClient): OkHttpClient {
    if (route == null) install(context.applicationContext)
    return base.newBuilder().also { route?.invoke(it) }.build()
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
          if (endpoint is InetSocketAddress && endpoint.port == 443 && routes.isLocal(endpoint.hostString, endpoint.address)) {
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
      b.dns(dns).socketFactory(sockets).eventListenerFactory { LocalHandshake(routes, ::after) }.addNetworkInterceptor { chain ->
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
    route = { builder.apply(it) }
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder().also { builder.apply(it) }.build()
    }
    NetworkingModule.setCustomClientBuilder(builder)
    WebSocketModule.setCustomClientBuilder(builder)
  }
}
