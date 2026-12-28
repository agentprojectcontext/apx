package dev.apx.voice

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference

/** An alarm that is ringing, over the lock screen: its words, and the buttons that stop it or leave it for later. */
class AlarmActivity : Activity() {
  private var id = ""

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    shown = WeakReference(this)
    draw(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    draw(intent)
  }

  override fun onDestroy() {
    if (shown?.get() === this) shown = null
    super.onDestroy()
  }

  private fun draw(from: Intent) {
    id = from.data?.schemeSpecificPart ?: return finish()
    // Stopped before this screen came up.
    if (!Settings(this).alarms.has(id)) return finish()
    val s = Settings(this)
    setContentView(LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.parseColor("#141416"))
      setPadding(dp(28), dp(28), dp(28), dp(28))
      addView(TextView(context).apply {
        text = from.getStringExtra(TEXT)
        textSize = 28f
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
      }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(48) })
      addView(button(s.label("alarmStop", "Stop"), "#3ec98b", "#0c1a13", PhoneAlarms.DONE))
      addView(button(s.label("alarmAgain", "In 10 minutes"), "#2a2a2e", "#ffffff", PhoneAlarms.AGAIN))
    })
  }

  private fun button(label: String, fill: String, ink: String, action: String) = Button(this).apply {
    text = label
    textSize = 18f
    isAllCaps = false
    stateListAnimator = null
    setTextColor(Color.parseColor(ink))
    background = GradientDrawable().apply { setColor(Color.parseColor(fill)); cornerRadius = dp(20).toFloat() }
    layoutParams = LinearLayout.LayoutParams(-1, dp(64)).apply { bottomMargin = dp(14) }
    setOnClickListener {
      PhoneAlarms.send(context, action, this@AlarmActivity.id).send()
      finish()
    }
  }

  private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

  companion object {
    private const val TEXT = "text"
    private var shown: WeakReference<AlarmActivity>? = null

    fun intent(context: Context, id: String, text: String): PendingIntent = PendingIntent.getActivity(context, 0,
      Intent(context, AlarmActivity::class.java).setData(Uri.fromParts("apx-alarm", id, null)).putExtra(TEXT, text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Stopped somewhere else, or it went quiet: its screen goes. */
    fun close(id: String) {
      val screen = shown?.get() ?: return
      screen.runOnUiThread { if (screen.id == id) screen.finish() }
    }
  }
}
