package dev.apx.voice

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.facebook.react.modules.network.CustomClientBuilder
import com.facebook.react.modules.network.NetworkingModule
import com.facebook.react.modules.network.OkHttpClientProvider
import com.facebook.react.modules.websocket.WebSocketModule
import java.net.*
import javax.net.SocketFactory
import okhttp3.Dns

// Keep the paired HTTPS name for SNI and certificate validation. Only TCP routing changes.
internal object WifiRoute {
  private val tailName = Regex("[a-z0-9-]+\\.[a-z0-9-]+\\.ts\\.net")
  private fun privateIp(value: String?): InetAddress? {
    if (value == null || !Regex("[0-9]{1,3}(\\.[0-9]{1,3}){3}").matches(value)) return null
    val bytes = value.split('.').map { it.toInt().takeIf { n -> n <= 255 }?.toByte() ?: return null }
    return InetAddress.getByAddress(bytes.toByteArray()).takeIf { it.isSiteLocalAddress }
  }

  fun install(context: Context) {
    val prefs = context.getSharedPreferences("apx.lan", Context.MODE_PRIVATE)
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
        val ip = privateIp(prefs.getString(hostname, null)) ?: return Dns.SYSTEM.lookup(hostname)
        val net = wifi(ip) ?: return Dns.SYSTEM.lookup(hostname)
        return try {
          net.socketFactory.createSocket().use { it.connect(InetSocketAddress(ip, 17443), 400) }
          listOf(InetAddress.getByAddress(hostname, ip.address))
        } catch (_: java.io.IOException) {
          Dns.SYSTEM.lookup(hostname)
        }
      }
    }
    val sockets = object : SocketFactory() {
      override fun createSocket() = object : Socket() {
        override fun connect(endpoint: SocketAddress, timeout: Int) {
          if (endpoint is InetSocketAddress && endpoint.port == 443 && tailName.matches(endpoint.hostString) &&
              endpoint.address != null && endpoint.address == privateIp(prefs.getString(endpoint.hostString, null))) {
            val network = wifi(endpoint.address) ?: throw ConnectException("Wi-Fi unavailable")
            network.bindSocket(this)
            super.connect(InetSocketAddress(endpoint.address, 17443), if (timeout > 0) minOf(timeout, 500) else 500)
          } else super.connect(endpoint, timeout)
        }
      }
      override fun createSocket(h: String, p: Int) = Socket(h,p)
      override fun createSocket(h: InetAddress, p: Int) = Socket(h,p)
      override fun createSocket(h: String, p: Int, a: InetAddress, b: Int) = Socket(h,p,a,b)
      override fun createSocket(h: InetAddress, p: Int, a: InetAddress, b: Int) = Socket(h,p,a,b)
    }
    val builder = CustomClientBuilder { b ->
      b.dns(dns).socketFactory(sockets).addNetworkInterceptor { chain ->
        val req = chain.request()
        val url = req.url
        val response = chain.proceed(req)
        if (url.isHttps && url.port == 443 && tailName.matches(url.host) && url.encodedPath.startsWith("/rpc/") &&
            req.header("Authorization")?.startsWith("Bearer apxd_") == true && response.isSuccessful) {
          val lan = privateIp(response.header("X-APX-LAN"))?.hostAddress
          if (prefs.getString(url.host, null) != lan) prefs.edit().putString(url.host, lan).apply()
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
