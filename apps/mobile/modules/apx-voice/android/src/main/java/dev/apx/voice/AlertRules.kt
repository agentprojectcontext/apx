package dev.apx.voice

import org.json.JSONObject

/** What this phone does with what the core tells it. No Android here, so plain tests cover it. */
internal object AlertRules {
  private val requests = setOf("input", "task", "due")

  /** Whether a notice sounds, by the owner's choice on this phone. */
  fun sounds(kind: String, mode: String): Boolean = when (mode) {
    "all" -> true
    "requests" -> kind in requests
    "messages" -> kind !in requests
    else -> false
  }

  /** The owner's quiet window, in minutes of the day; it may cross midnight. */
  fun quiet(from: String?, to: String?, minute: Int): Boolean {
    val a = minutes(from) ?: return false
    val b = minutes(to) ?: return false
    return if (a <= b) minute in a until b else minute >= a || minute < b
  }

  private fun minutes(at: String?): Int? {
    val (h, m) = Regex("^(\\d{1,2}):(\\d{2})$").find(at ?: return null)?.destructured ?: return null
    return h.toInt() * 60 + m.toInt()
  }

  /** In quiet hours only a question or an error reaches the phone. */
  fun urgent(notice: JSONObject): Boolean = notice.optString("kind") == "input" || notice.optString("level") == "error"

  fun forPhone(alarm: JSONObject): Boolean = alarm.optString("on") != "computer"

  /** One the owner did not ask for may be silent by then: only the core's word rings it. */
  fun byItself(alarm: JSONObject): Boolean = forPhone(alarm) && !alarm.optBoolean("soft")

  /** How long to wait before the next try to connect. */
  fun retryMs(attempt: Int): Long = minOf(5 * 60_000L, 2_000L shl minOf(attempt, 10))
}
