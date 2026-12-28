package dev.apx.voice

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.concurrent.TimeUnit

/**
 * Keeps this phone within the core's reach with the app closed, with no outside push service: one socket that carries
 * only notices and alarms. With the app on screen it stays quiet, the app shows them itself.
 */
class AlertService : Service() {
  private val thread = HandlerThread("apx-alerts").apply { start() }
  private val work by lazy { Handler(thread.looper) }
  private lateinit var settings: Settings
  private lateinit var client: OkHttpClient
  private var socket: WebSocket? = null
  private var attempt = 0
  private val connect = Runnable { open() }
  /** News on its way to the screen, by its id. Only touched on `work`. */
  private val waiting = HashMap<String, Runnable>()
  private val network = object : ConnectivityManager.NetworkCallback() {
    // Another network: the old socket may never notice it died.
    override fun onAvailable(network: Network) = work.post { attempt = 0; again(500) }.let { }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    settings = Settings(this)
    client = WifiRoute.client(this, Core.http.newBuilder().pingInterval(60, TimeUnit.SECONDS).build())
    running = true
    getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!foreground() || !settings.alerts || !settings.paired()) {
      stopSelf()
      return START_NOT_STICKY
    }
    work.post { if (socket == null) again(0) }
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
    work.removeCallbacksAndMessages(null)
    socket?.cancel()
    socket = null
    thread.quitSafely()
    super.onDestroy()
  }

  private fun again(ms: Long) {
    socket?.cancel()
    socket = null
    work.removeCallbacks(connect)
    work.postDelayed(connect, ms)
  }

  private fun open() {
    if (!settings.alerts || !settings.paired()) return stopSelf()
    val at = Uri.parse(Core(settings.url, settings.token).socket("/ws")).buildUpon().appendQueryParameter("token", settings.token).build()
    socket = client.newWebSocket(Request.Builder().url(at.toString()).build(), Listener())
  }

  private inner class Listener : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      webSocket.send(JSONObject().put("t", "hello").put("protocol", 1).put("role", "operator")
        .put("client", JSONObject().put("name", "apx-mobile-alerts").put("version", "1"))
        .put("events", JSONArray(listOf("alarm.updated", "notification.updated"))).toString())
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
      work.post { if (webSocket === socket) runCatching { frame(JSONObject(text)) }.onFailure { Log.w(TAG, "frame: $it") } }
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
  }

  private fun lost(ws: WebSocket) {
    work.post { if (ws === socket) again(AlertRules.retryMs(attempt++)) }
  }

  private fun frame(f: JSONObject) {
    when (f.optString("t")) {
      "welcome" -> {
        attempt = 0
        val list = core().call("alarms.list", JSONObject()).getJSONArray("alarms")
        PhoneAlarms.replace(this, (0 until list.length()).map { list.getJSONObject(it) })
      }
      "event" -> {
        val payload = f.getJSONObject("payload")
        when (f.optString("type")) {
          "alarm.updated" -> alarm(payload.getJSONObject("alarm"))
          "notification.updated" -> notice(payload.getJSONObject("notification"))
        }
      }
    }
  }

  private fun alarm(a: JSONObject) {
    if (!AlertRules.forPhone(a)) return
    when (a.optString("state")) {
      "pending" -> if (AlertRules.byItself(a)) PhoneAlarms.set(this, a)
      "rung" -> PhoneAlarms.ring(this, a.getString("id"), a)
      else -> PhoneAlarms.drop(this, a.getString("id"))
    }
  }

  private fun notice(n: JSONObject) {
    val manager = getSystemService(NotificationManager::class.java)
    val id = n.getString("id")
    val alarm = n.optString("ref").takeIf { it.startsWith("alarm:") }?.removePrefix("alarm:")
    waiting.remove(id)?.let { work.removeCallbacks(it) }
    if (n.has("read_at")) {
      if (alarm != null) PhoneAlarms.drop(this, alarm)
      return manager.cancel(id, NOTICE)
    }
    if (n.has("rings") || onScreen()) return
    // The owner may be reading that very chat on the computer: it is read in a moment, and never reaches the phone.
    val show = Runnable {
      waiting.remove(id)
      runCatching { news(n) }.onFailure { Log.w(TAG, "notice: $it") }
    }
    waiting[id] = show
    work.postDelayed(show, if (AlertRules.urgent(n)) 0 else SEEN_MS)
  }

  /** Ordinary news: the app's own icon in the status bar, never over what they are doing. Only `rings` pops up. */
  private fun news(n: JSONObject) {
    if (onScreen()) return
    val manager = getSystemService(NotificationManager::class.java)
    val id = n.getString("id")
    if (!AlertRules.urgent(n)) {
      val prefs = core().call("notices.get", JSONObject())
      val now = Calendar.getInstance()
      if (AlertRules.quiet(prefs.optString("quiet_from"), prefs.optString("quiet_to"), now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE))) return
    }
    val sounds = AlertRules.sounds(n.optString("kind"), settings.noticeSound)
    val link = Uri.Builder().scheme("apx").authority("open")
    n.optString("thread_id").takeIf { it.isNotEmpty() }?.let { link.appendQueryParameter("t", it) }
    n.optString("ref").takeIf { it.isNotEmpty() }?.let { link.appendQueryParameter("k", n.optString("kind")).appendQueryParameter("r", it) }
    manager.notify(id, NOTICE, Notification.Builder(this, newsChannel(manager, sounds))
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(n.optString("title"))
      .setContentText(n.optString("body"))
      .setStyle(Notification.BigTextStyle().bigText(n.optString("body")))
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(this, id.hashCode(),
        Intent(Intent.ACTION_VIEW, link.build()).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      .build())
  }

  private fun newsChannel(manager: NotificationManager, sounds: Boolean): String {
    val id = if (sounds) "apx-news-sound" else "apx-news"
    manager.createNotificationChannel(NotificationChannel(id,
      if (sounds) settings.label("newsSoundChannel", "Notices, with sound") else settings.label("newsChannel", "Notices"),
      if (sounds) NotificationManager.IMPORTANCE_DEFAULT else NotificationManager.IMPORTANCE_LOW).apply {
      if (sounds) setSound(Uri.parse("android.resource://$packageName/raw/message"),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build())
    })
    return id
  }

  private fun core() = Core(settings.url, settings.token, client)

  /** The app itself is in front: this service alone never counts as that. */
  private fun onScreen(): Boolean = ActivityManager.RunningAppProcessInfo().also { ActivityManager.getMyMemoryState(it) }.importance <=
    ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND

  private fun foreground(): Boolean = try {
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, settings.label("alertsChannel", "Connected"), NotificationManager.IMPORTANCE_MIN))
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
    val n = Notification.Builder(this, CHANNEL).setSmallIcon(applicationInfo.icon).setOngoing(true).setContentIntent(open)
      .setContentTitle(settings.label("alertsTitle", "Ready to alert you")).build()
    if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
    else startForeground(ID, n)
    true
  } catch (e: Exception) {
    Log.w(TAG, "foreground: $e")
    false
  }

  companion object {
    private const val TAG = "apx-alerts"
    private const val CHANNEL = "apx-alerts"
    private const val ID = 7450
    private const val NOTICE = 7452
    private const val SEEN_MS = 10_000L
    @Volatile var running = false
      private set

    fun start(context: Context) {
      val s = Settings(context)
      if (!s.alerts || !s.paired()) return
      try {
        context.startForegroundService(Intent(context, AlertService::class.java))
      } catch (e: Exception) {
        Log.w(TAG, "start: $e")
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, AlertService::class.java))
    }
  }
}
