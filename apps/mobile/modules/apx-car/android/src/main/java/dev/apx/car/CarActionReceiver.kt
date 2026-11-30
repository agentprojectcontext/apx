package dev.apx.car

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.widget.Toast
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Offers arriving, and the owner's answers to them from any surface: one place so they all land the same way. */
object CarAnswers {
  private const val TAG = "ApxCar"

  /** New offers from a position (or the next place after "another place"): store and announce once. */
  fun deliver(context: Context, alerts: List<CarAlert>) = CarOfferDelivery.deliver(
    alerts,
    carConnected = TripController.sources().car,
    phone = { CarNotifications.showAlert(context, it) },
    conversation = { CarConversation.postFromApx(context, it.spoken, CarConversation.Topic.ALERT) },
    cancelPhone = { CarNotifications.cancelAlert(context, it.id) },
  )

  /**
   * Records off the main thread; `done` receives the refreshed offer on the main thread. The offer leaves every
   * surface at once, so a second tap at the next red light does not answer it twice.
   */
  fun answer(context: Context, alert: CarAlert, action: String, done: (CarAlert?) -> Unit = {}) {
    val app = context.applicationContext
    CarAlertStore.remove(alert.id)
    CarNotifications.cancelAlert(app, alert.id)
    CarCore.answer(app, alert.id, action) { result ->
      val next = result?.optJSONObject("next")?.let(CarAlert::from)
      val refreshed = result?.optJSONObject("alert")?.let(CarAlert::from)
      Handler(Looper.getMainLooper()).post {
        // The acknowledgement first, then the next place: read aloud in that order.
        try {
          done(refreshed)
          if (next != null) deliver(app, listOf(next))
        } catch (error: RuntimeException) {
          Log.w(TAG, "answer display failed: ${error.javaClass.simpleName}")
        }
      }
    }
  }

  /** Opens Google Maps on the phone (falls back to whatever opens the link). */
  fun openMaps(context: Context, url: String): Boolean {
    val view = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return try {
      context.startActivity(Intent(view).setPackage(MapsDetector.PACKAGE))
      true
    } catch (_: Exception) {
      try {
        context.startActivity(view)
        true
      } catch (error: Exception) {
        Log.w(TAG, "could not open the route: ${error.javaClass.simpleName}")
        false
      }
    }
  }
}

/** The car.* calls the phone makes outside a trip's start and end. */
object CarCore {
  fun answer(context: Context, alertId: String, action: String, done: (JSONObject?) -> Unit) =
    CoreClient.send(context, "car.answer", JSONObject().put("alert_id", alertId).put("action", action), done)

  fun errand(context: Context, taskId: String, action: String, done: (JSONObject?) -> Unit = {}) =
    CoreClient.send(context, "car.errand", JSONObject().put("task_id", taskId).put("action", action), done)
}

/** Answers from the phone's heads-up and from the "APX" conversation (voice reply, mark as read). */
class CarActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    when (intent.action) {
      ACTION_ANSWER -> {
        val alert = CarAlertStore.get(intent.getStringExtra(EXTRA_ALERT).orEmpty())
        val action = intent.getStringExtra(EXTRA_ACTION).orEmpty()
        val alertId = intent.getStringExtra(EXTRA_ALERT).orEmpty()
        CarNotifications.cancelAlert(app, alertId)
        val pending = goAsync()
        val finish = { pending.finish() }
        if (alert != null) CarAnswers.answer(app, alert, action) { finish() }
        else CarCore.answer(app, alertId, action) { finish() }
      }
      ACTION_REPLY, ACTION_REPLY_NOTICE -> {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CarNotifications.KEY_REPLY)
          ?.toString()?.trim().orEmpty()
        if (text.isEmpty()) return
        CarReplyDispatch.reply(
          notice = intent.action == ACTION_REPLY_NOTICE,
          text = text,
          toAgent = { AgentChat.ask(app, it) { words -> CarConversation.postNotice(app, words) } },
          toConversation = {
            CarConversation.postFromOwner(app, it)
            CarReplies.handle(app, it)
          },
        )
      }
      ACTION_READ -> CarConversation.clear(app)
      ACTION_READ_NOTICE -> androidx.core.app.NotificationManagerCompat.from(app).cancel(CarNotifications.CONNECTION_ID)
    }
  }

  companion object {
    const val ACTION_ANSWER = "dev.apx.car.ANSWER"
    const val ACTION_REPLY = "dev.apx.car.REPLY"
    const val ACTION_REPLY_NOTICE = "dev.apx.car.REPLY_NOTICE"
    const val ACTION_READ = "dev.apx.car.READ"
    const val ACTION_READ_NOTICE = "dev.apx.car.READ_NOTICE"
    const val EXTRA_ALERT = "alert_id"
    const val EXTRA_ACTION = "action"
    const val EXTRA_URL = "url"

    /**
     * An answer button. Those that open the route go through [CarAnswerActivity]: since Android 12 a receiver started
     * from a notification may not open another app.
     */
    fun answerIntent(context: Context, alert: CarAlert, action: String, requestCode: Int): PendingIntent {
      val url = alert.urlFor(action)
      if (CarActions.opensRoute(action) && url != null) {
        val open = Intent(context, CarAnswerActivity::class.java)
          .putExtra(EXTRA_ALERT, alert.id)
          .putExtra(EXTRA_ACTION, action)
          .putExtra(EXTRA_URL, url)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
        return PendingIntent.getActivity(
          context, requestCode, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      }
      val answer = Intent(context, CarActionReceiver::class.java)
        .setAction(ACTION_ANSWER)
        .putExtra(EXTRA_ALERT, alert.id)
        .putExtra(EXTRA_ACTION, action)
      return PendingIntent.getBroadcast(
        context, requestCode, answer, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    const val EXTRA_TASK = "task_id"

    /** An errand row's route (the widget): records that the owner is going, then opens Maps to its best place. */
    fun errandIntent(context: Context, taskId: String, place: CarPlace, requestCode: Int): PendingIntent {
      val open = Intent(context, CarAnswerActivity::class.java)
        .putExtra(EXTRA_TASK, taskId)
        .putExtra(EXTRA_URL, CarActions.routeTo(place))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
      return PendingIntent.getActivity(
        context, requestCode, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    /** Mutable: the system fills in the spoken reply. */
    fun replyIntent(context: Context, notice: Boolean = false): PendingIntent = PendingIntent.getBroadcast(
      context,
      if (notice) 43 else 40,
      Intent(context, CarActionReceiver::class.java).setAction(if (notice) ACTION_REPLY_NOTICE else ACTION_REPLY),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )

    fun readIntent(context: Context, notice: Boolean = false): PendingIntent = PendingIntent.getBroadcast(
      context,
      if (notice) 42 else 41,
      Intent(context, CarActionReceiver::class.java).setAction(if (notice) ACTION_READ_NOTICE else ACTION_READ),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }
}

/**
 * A heads-up's "Go now" / "Add as a stop": records the answer first (opening Maps hands the foreground away, and an
 * OEM that freezes the app on the way out would lose it), then opens the route. It draws nothing.
 */
class CarAnswerActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val alertId = intent.getStringExtra(CarActionReceiver.EXTRA_ALERT).orEmpty()
    val action = intent.getStringExtra(CarActionReceiver.EXTRA_ACTION).orEmpty()
    val url = intent.getStringExtra(CarActionReceiver.EXTRA_URL).orEmpty()
    val taskId = intent.getStringExtra(CarActionReceiver.EXTRA_TASK).orEmpty()
    val app = applicationContext
    val recorded = CountDownLatch(1)
    val refreshed = AtomicReference<CarAlert?>()
    val accept: (CarAlert?) -> Unit = { latest ->
      refreshed.set(latest?.takeIf { it.id == alertId })
      recorded.countDown()
    }
    val alert = CarAlertStore.get(alertId)
    if (taskId.isNotEmpty()) CarCore.errand(app, taskId, "navigate") { recorded.countDown() }
    else if (alert != null) CarAnswers.answer(app, alert, action, accept)
    else {
      CarNotifications.cancelAlert(app, alertId)
      CarCore.answer(app, alertId, action) { result -> accept(result?.optJSONObject("alert")?.let(CarAlert::from)) }
    }
    Thread {
      recorded.await(3, TimeUnit.SECONDS)
      runOnUiThread {
        val route = CarRoutes.answeredUrl(action, url, refreshed.get())
        if (route == null || !CarAnswers.openMaps(this, route)) {
          Toast.makeText(this, carString(R.string.apx_car_navigate_failed), Toast.LENGTH_SHORT).show()
        }
        finish()
      }
    }.start()
  }
}
