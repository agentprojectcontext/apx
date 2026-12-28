package dev.apx.voice

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.provider.Settings as AndroidSettings
import android.util.Log
import org.json.JSONObject
import java.time.Instant

/**
 * What the owner asked to be told on this phone: each waits with the system, so it comes on time with the app closed,
 * the phone asleep or the computer out of reach. A notice sounds once; an alarm (`insist`) goes on until it is stopped.
 */
internal object PhoneAlarms {
  private const val CHANNEL = "apx-alarm"
  /** The notices' own channel, made by the app (src/notifications.ts). */
  private const val NOTICES = "apx-sound"
  private const val RING_FOR_MS = 60_000L
  private const val AGAIN_MS = 10 * 60_000L
  const val RING = "dev.apx.voice.ALARM_RING"
  const val HUSH = "dev.apx.voice.ALARM_HUSH"
  const val DONE = "dev.apx.voice.ALARM_DONE"
  const val AGAIN = "dev.apx.voice.ALARM_AGAIN"

  /** Every alarm the core still has waiting: ones gone from its list are let go of. */
  @Synchronized fun replace(context: Context, waiting: List<JSONObject>) {
    val s = Settings(context)
    val kept = s.alarms
    val ids = waiting.map { it.getString("id") }.toSet()
    for (id in kept.keys().asSequence().toList()) {
      if (id !in ids && !kept.getJSONObject(id).optBoolean("again") && kept.getJSONObject(id).optLong("due") > System.currentTimeMillis()) drop(context, id)
    }
    waiting.filter { AlertRules.byItself(it) }.forEach { set(context, it) }
  }

  @Synchronized fun set(context: Context, alarm: JSONObject) {
    val id = alarm.getString("id")
    val due = alarm.optLong("due", 0).takeIf { it > 0 } ?: Instant.parse(alarm.getString("at")).toEpochMilli()
    val s = Settings(context)
    s.alarms = s.alarms.put(id, JSONObject().put("id", id).put("text", alarm.optString("text")).put("by", alarm.optString("by"))
      .put("thread_id", alarm.optString("thread_id")).put("due", due).put("again", alarm.optBoolean("again"))
      .put("insist", alarm.optBoolean("insist")))
    val manager = context.getSystemService(AlarmManager::class.java)
    try {
      if (alarm.optBoolean("insist")) manager.setAlarmClock(AlarmManager.AlarmClockInfo(due, open(context, alarm)), send(context, RING, id))
      else manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, due, send(context, RING, id))
    } catch (e: SecurityException) {
      // Exact alarms not allowed on this phone: it still rings, maybe some minutes late.
      manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, due, send(context, RING, id))
    }
  }

  /** Set again after the phone restarted: the system forgets them. */
  @Synchronized fun restore(context: Context) {
    val all = Settings(context).alarms
    all.keys().asSequence().toList().forEach { set(context, all.getJSONObject(it)) }
  }

  /** Called off, stopped on another device or done here. */
  @Synchronized fun drop(context: Context, id: String) {
    val s = Settings(context)
    s.alarms = s.alarms.apply { remove(id) }
    val manager = context.getSystemService(AlarmManager::class.java)
    manager.cancel(send(context, RING, id))
    manager.cancel(send(context, HUSH, id))
    notices(context).cancel(id, NOTICE)
    AlarmActivity.close(id)
  }

  @Synchronized fun forget(context: Context) {
    Settings(context).alarms.keys().asSequence().toList().forEach { drop(context, it) }
  }

  /** Its time, by this phone's own clock or the core's word, whichever comes first: it rings once. */
  @Synchronized fun ring(context: Context, id: String, told: JSONObject? = null) {
    val s = Settings(context)
    val alarm = s.alarms.optJSONObject(id) ?: told ?: return
    if (alarm.optBoolean("ringing")) return
    context.getSystemService(AlarmManager::class.java).cancel(send(context, RING, id))
    s.alarms = s.alarms.put(id, JSONObject(alarm.toString()).put("id", id).put("due", System.currentTimeMillis()).put("ringing", true))
    show(context, alarm.put("id", id), true)
    val until = System.currentTimeMillis() + RING_FOR_MS
    context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, until, send(context, HUSH, id))
  }

  /** Nobody stopped it: it goes quiet and stays as a notice. */
  @Synchronized fun hush(context: Context, id: String) {
    val s = Settings(context)
    val alarm = s.alarms.optJSONObject(id) ?: return
    s.alarms = s.alarms.apply { remove(id) }
    if (!alarm.optBoolean("insist")) return
    AlarmActivity.close(id)
    show(context, alarm, false)
  }

  /** Rings again in a while, on this phone only. */
  @Synchronized fun again(context: Context, id: String) {
    val alarm = Settings(context).alarms.optJSONObject(id) ?: return
    drop(context, id)
    set(context, JSONObject(alarm.toString()).put("id", "$id~again").put("ringing", false).put("again", true)
      .put("due", System.currentTimeMillis() + AGAIN_MS))
  }

  private fun show(context: Context, alarm: JSONObject, ringing: Boolean) {
    val s = Settings(context)
    val id = alarm.getString("id")
    val insist = alarm.optBoolean("insist")
    // A notice reads like the agent's message: who, then the words. An alarm is its words.
    val by = alarm.optString("by")
    val (title, body) = if (insist || by.isEmpty()) alarm.optString("text") to by else by to alarm.optString("text")
    val b = Notification.Builder(context, if (insist) alarmChannel(context) else NOTICES)
      .setSmallIcon(R.drawable.apx_alarm)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setCategory(if (insist) Notification.CATEGORY_ALARM else Notification.CATEGORY_REMINDER)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setContentIntent(open(context, alarm))
      .setDeleteIntent(send(context, DONE, id))
      .setAutoCancel(true)
      .setOnlyAlertOnce(!ringing)
    if (insist && ringing) {
      // Its own screen, with the button that stops it: over the lock screen, or kept on top while the phone is in use.
      val stop = AlarmActivity.intent(context, id, alarm.optString("text"))
      b.setContentIntent(stop).setFullScreenIntent(stop, true).setAutoCancel(false).setOngoing(true)
      b.addAction(Notification.Action.Builder(null, s.label("alarmAgain", "In 10 minutes"), send(context, AGAIN, id)).build())
      b.addAction(Notification.Action.Builder(null, s.label("alarmStop", "Stop"), send(context, DONE, id)).build())
    }
    val n = b.build()
    if (insist && ringing) n.flags = n.flags or Notification.FLAG_INSISTENT
    notices(context).notify(id, NOTICE, n)
  }

  fun sound(context: Context): Uri? = Settings(context).alarmSound.takeIf { it.isNotEmpty() }?.let { Uri.parse(it) }
    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

  fun soundName(context: Context): String = runCatching { RingtoneManager.getRingtone(context, sound(context))?.getTitle(context) }.getOrNull() ?: ""

  fun useSound(context: Context, sound: Uri?) {
    Settings(context).alarmSound = sound?.takeIf { it != AndroidSettings.System.DEFAULT_ALARM_ALERT_URI }?.toString() ?: ""
  }

  /** Android fixes a channel's sound when it is made: one per sound, and the ones no longer in use go. */
  private fun alarmChannel(context: Context): String {
    val manager = notices(context)
    val sound = sound(context)
    val id = "$CHANNEL-${sound.toString().hashCode()}"
    manager.notificationChannels.filter { it.id.startsWith(CHANNEL) && it.id != id }.forEach { manager.deleteNotificationChannel(it.id) }
    manager.createNotificationChannel(NotificationChannel(id, Settings(context).label("alarmChannel", "Alarms"), NotificationManager.IMPORTANCE_HIGH).apply {
      setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 500, 400, 500, 400)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    })
    return id
  }

  private fun open(context: Context, alarm: JSONObject): PendingIntent {
    val uri = Uri.Builder().scheme("apx").authority("open").appendQueryParameter("k", "due")
      .appendQueryParameter("r", "alarm:${alarm.getString("id").removeSuffix("~again")}")
      .apply { alarm.optString("thread_id").takeIf { it.isNotEmpty() }?.let { appendQueryParameter("t", it) } }.build()
    return PendingIntent.getActivity(context, alarm.getString("id").hashCode(),
      Intent(Intent.ACTION_VIEW, uri).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** The id is in the address too: the system tells two waiting intents apart by it, never by their extras. */
  fun send(context: Context, action: String, id: String): PendingIntent = PendingIntent.getBroadcast(context, 0,
    Intent(context, AlarmReceiver::class.java).setAction(action).setData(Uri.fromParts("apx-alarm", id, null)),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

  private fun notices(context: Context) = context.getSystemService(NotificationManager::class.java)
  private const val NOTICE = 7451
}

/** An alarm's moments: it rings, it goes quiet, the owner stops it or asks for it again. */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.data?.schemeSpecificPart ?: return
    when (intent.action) {
      PhoneAlarms.RING -> PhoneAlarms.ring(context, id)
      PhoneAlarms.HUSH -> PhoneAlarms.hush(context, id)
      PhoneAlarms.AGAIN -> {
        PhoneAlarms.again(context, id)
        stop(context, id)
      }
      PhoneAlarms.DONE -> {
        PhoneAlarms.drop(context, id)
        stop(context, id)
      }
    }
  }

  /** Stopped here, it stops on the computer too. Best effort: this phone is already quiet. */
  private fun stop(context: Context, id: String) {
    val s = Settings(context)
    if (!s.paired() || id.endsWith("~again")) return
    val done = goAsync()
    Thread {
      try {
        Core(s.url, s.token, WifiRoute.client(context, Core.http)).call("alarms.dismiss", JSONObject().put("id", id), effect = true, timeoutS = 8)
      } catch (e: Exception) {
        Log.d("apx-alarm", "not told: $e")
      } finally {
        done.finish()
      }
    }.start()
  }
}

/** The phone started, or the app was updated: the alarms are set again and it connects again. */
class AlertBoot : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    PhoneAlarms.restore(context)
    AlertService.start(context)
  }
}
