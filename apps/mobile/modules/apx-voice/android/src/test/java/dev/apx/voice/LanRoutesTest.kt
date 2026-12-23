package dev.apx.voice

import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.net.ssl.*
import kotlin.concurrent.thread
import org.junit.Assert.*
import org.junit.Test

class LanRoutesTest {
  private val host = "core.example.ts.net"
  private val saved = mutableMapOf<String, String?>()
  private var clock = 0L
  private val default = SSLSocketFactory.getDefault() as SSLSocketFactory
  private val routes = LanRoutes({ saved[it] }, { h, ip -> saved[h] = ip }, { clock })

  @Test fun onlyAPrivateAddressIsLearned() {
    routes.learn(host, "203.0.113.4")
    assertNull(routes.ip(host))
    routes.learn(host, "192.168.1.20")
    assertEquals("192.168.1.20", routes.ip(host)?.hostAddress)
    routes.learn(host, null)
    assertNull(routes.ip(host))
  }

  @Test fun theCoreAnsweringKeepsItsName() {
    routes.learn(host, "192.168.1.20")
    assertEquals(host, routes.answering(host) { LanAnswer.CORE }?.hostName)
  }

  @Test fun anAddressThatIsNotTheCoreRestsAndIsTriedAgainLater() {
    routes.learn(host, "192.168.1.20")
    assertNull(routes.answering(host) { LanAnswer.NOT_CORE })
    routes.learn(host, "192.168.1.20")
    assertNull("resting", routes.answering(host) { fail("asked while resting"); LanAnswer.CORE })
    clock += LanRoutes.REST_MS + 1
    assertNotNull("kept, for a phone that has no other way to learn it", routes.answering(host) { LanAnswer.CORE })
  }

  @Test fun anotherAddressDoesNotWaitForTheOldOnesRest() {
    routes.learn(host, "192.168.1.20")
    routes.rest(host)
    routes.learn(host, "192.168.1.21")
    assertEquals("192.168.1.21", routes.ip(host)?.hostAddress)
  }

  @Test fun anAddressGivenAsLocalStaysSoForTheConnectionThatTookIt() {
    routes.learn(host, "192.168.1.20")
    val given = routes.answering(host) { LanAnswer.CORE }
    routes.rest(host)
    assertTrue("resting", routes.isLocal(host, given))
    routes.learn(host, "192.168.1.21")
    assertTrue("another one learned", routes.isLocal(host, given))
    assertFalse("the usual route", routes.isLocal(host, InetAddress.getByName("100.64.0.7")))
    assertFalse("another core", routes.isLocal("other.example.ts.net", given))
  }

  @Test fun anAddressNeverGivenIsNotLocal() {
    routes.learn(host, "192.168.1.20")
    assertNull(routes.answering(host) { LanAnswer.NOT_CORE })
    assertFalse(routes.isLocal(host, InetAddress.getByName("192.168.1.20")))
    assertFalse(routes.isLocal(host, null))
  }

  @Test fun aCoreThatIsJustOffIsTriedAgainAtOnce() {
    routes.learn(host, "192.168.1.20")
    assertNull(routes.answering(host) { LanAnswer.UNREACHABLE })
    assertNotNull(routes.answering(host) { LanAnswer.CORE })
  }

  @Test fun aClosedPortIsUnreachable() {
    val free = ServerSocket(0, 5, InetAddress.getLoopbackAddress()).use { at(it) }
    assertEquals(LanAnswer.UNREACHABLE, LanRoutes.ask(host, free, default))
  }

  @Test(timeout = 20_000) fun aPortThatOpensButNeverShakesHandsIsGivenUp() {
    ServerSocket(0, 5, InetAddress.getLoopbackAddress()).use { server ->
      assertEquals(LanAnswer.NOT_CORE, LanRoutes.ask(host, at(server), default, 200))
    }
  }

  @Test(timeout = 20_000) fun aPortThatDoesNotSpeakTlsIsRefused() {
    ServerSocket(0, 5, InetAddress.getLoopbackAddress()).use { server ->
      thread { runCatching { server.accept().use { it.getOutputStream().write("HTTP/1.1 400\r\n\r\n".toByteArray()) } } }
      assertEquals(LanAnswer.NOT_CORE, LanRoutes.ask(host, at(server), default))
    }
  }

  @Test(timeout = 60_000) fun onlyTheCoresOwnCertificateCounts() {
    val tls = certificateFor(host)
    (tls.serverSocketFactory.createServerSocket(0, 5, InetAddress.getLoopbackAddress()) as SSLServerSocket).use { server ->
      thread { runCatching { while (true) server.accept().use { runCatching { (it as SSLSocket).startHandshake() } } } }
      assertEquals(LanAnswer.CORE, LanRoutes.ask(host, at(server), tls.socketFactory, 10_000))
      assertEquals("another core's name", LanAnswer.NOT_CORE, LanRoutes.ask("other.example.ts.net", at(server), tls.socketFactory, 10_000))
      assertEquals("not trusted", LanAnswer.NOT_CORE, LanRoutes.ask(host, at(server), default, 10_000))
    }
  }

  private fun at(server: ServerSocket) = InetSocketAddress(server.inetAddress, server.localPort)

  /** A TLS context that serves, and trusts, a certificate made for `name`. */
  private fun certificateFor(name: String): SSLContext {
    val dir = Files.createTempDirectory("apx-lan").toFile()
    try {
      val file = File(dir, "keys.p12")
      val made = ProcessBuilder(
        File(System.getProperty("java.home"), "bin/keytool").path, "-genkeypair", "-alias", "core", "-keyalg", "RSA",
        "-dname", "CN=$name", "-ext", "SAN=dns:$name", "-storetype", "PKCS12", "-keystore", file.path, "-storepass", "test-only",
      ).redirectErrorStream(true).start()
      assertTrue(made.waitFor(40, TimeUnit.SECONDS) && made.exitValue() == 0)
      val store = KeyStore.getInstance("PKCS12").apply { file.inputStream().use { load(it, "test-only".toCharArray()) } }
      val keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, "test-only".toCharArray()) }
      val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }
      return SSLContext.getInstance("TLS").apply { init(keys.keyManagers, trust.trustManagers, null) }
    } finally {
      dir.deleteRecursively()
    }
  }
}
