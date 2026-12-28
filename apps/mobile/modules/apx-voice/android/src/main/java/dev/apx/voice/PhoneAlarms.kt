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
import android.os.Build
import android.util.Log
import org.json.JSONObject
import java.time.Instant

/**
 * The owner's alarms on this phone: each waits in the system's own alarm clock, so it rings on time with the app
 * closed, the phone asleep or the computer out of reach. Rings like an alarm until it is stopped, or for a while.
 */
internal object PhoneAlarms {
  private const val CHANNEL = "apx-alarm"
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
      .put("thread_id", alarm.optString("thread_id")).put("due", due).put("again", alarm.optBoolean("again")))
    val manager = context.getSystemService(AlarmManager::class.java)
    try {
      manager.setAlarmClock(AlarmManager.AlarmClockInfo(due, open(context, alarm)), send(context, RING, id))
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
    val manager = notices(context)
    val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, s.label("alarmChannel", "Alarms"), NotificationManager.IMPORTANCE_HIGH).apply {
      setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 500, 400, 500, 400)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    })
    val b = Notification.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.apx_alarm)
      .setContentTitle(alarm.optString("text"))
      .setContentText(alarm.optString("by"))
      .setCategory(Notification.CATEGORY_ALARM)
      .setContentIntent(open(context, alarm))
      .setDeleteIntent(send(context, DONE, id))
      .setAutoCancel(true)
      .setOnlyAlertOnce(!ringing)
    if (ringing) {
      b.setFullScreenIntent(open(context, alarm), true)
      b.addAction(Notification.Action.Builder(null, s.label("alarmAgain", "In 10 minutes"), send(context, AGAIN, id)).build())
      b.addAction(Notification.Action.Builder(null, s.label("alarmDone", "Done"), send(context, DONE, id)).build())
    }
    val n = b.build()
    if (ringing) n.flags = n.flags or Notification.FLAG_INSISTENT
    manager.notify(id, NOTICE, n)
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
  private fun send(context: Context, action: String, id: String): PendingIntent = PendingIntent.getBroadcast(context, 0,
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
