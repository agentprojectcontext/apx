package dev.apx.car

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.car.app.connection.CarConnection
import androidx.lifecycle.Observer

/** One AndroidX observer shared by the notification listener and the projected car screen. Main thread only. */
internal object CarProjection {
  private val main = Handler(Looper.getMainLooper())
  private var watch: Watch? = null
  private var screen: Any? = null
  @Volatile private var validUntil = 0L

  fun current(): Boolean = SystemClock.elapsedRealtime() < validUntil

  fun screenOpened(app: Context, owner: Any) {
    screen = owner
    refresh(app)
  }

  fun screenClosed(app: Context, owner: Any) {
    if (screen !== owner) return
    screen = null
    refresh(app)
  }

  fun refresh(app: Context) {
    if (Looper.myLooper() != Looper.getMainLooper()) {
      main.post { refresh(app) }
      return
    }
    watch?.close()
    if ((!ApxCarListener.connected && screen == null) || !CarPrefs(app).active) {
      report(app, false)
      return
    }
    try {
      val next = Watch(app.applicationContext)
      watch = next
      next.open()
    } catch (_: RuntimeException) {
      watch?.close()
      report(app, false)
    }
  }

  private fun report(app: Context, projecting: Boolean) {
    val wasConnected = TripController.sources().car
    validUntil = if (projecting) SystemClock.elapsedRealtime() + 15_000L else 0L
    TripController.update(app, { it.projection(projecting) })
    if (projecting && !wasConnected) ApxCarListener.refreshNow()
  }

  // LiveData reports changes, not liveness. Request a fresh snapshot during projection only: a missed
  // disconnect broadcast or a provider that stops answering must not leave the GPS subscribed indefinitely.
  private class Watch(val app: Context) : Observer<Int> {
    private val state = CarConnection(app).type
    private val renew = Runnable { refresh(app) }
    private val expired = Runnable {
      if (watch === this) {
        close()
        report(app, false)
      }
    }

    fun open() {
      main.postDelayed(expired, 5_000L)
      state.observeForever(this)
    }

    override fun onChanged(value: Int) {
      if (watch !== this) return
      main.removeCallbacks(expired)
      main.removeCallbacks(renew)
      val connected = value == CarConnection.CONNECTION_TYPE_PROJECTION && CarPrefs(app).active
      if (connected) main.postDelayed(renew, 10_000L)
      report(app, connected)
    }

    fun close() {
      watch = null
      main.removeCallbacks(expired)
      main.removeCallbacks(renew)
      try { state.removeObserver(this) } catch (_: IllegalArgumentException) { /* Registration failed. */ }
    }
  }
}
