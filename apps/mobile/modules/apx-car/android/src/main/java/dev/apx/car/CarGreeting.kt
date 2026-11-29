package dev.apx.car

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import java.util.Locale

/** Uses the phone's installed speech voice, without a microphone, model request or call history. */
object CarGreeting {
  private const val TAG = "ApxCarGreeting"
  private val main = Handler(Looper.getMainLooper())
  private var current: Playback? = null

  fun update(context: Context, disconnected: Boolean = false) {
    val app = context.applicationContext
    val prefs = CarPrefs(app)
    val trip = prefs.tripId
    CarGreetingFlow(
      { prefs.greetedTrip }, { prefs.setGreetedTrip(it) },
      { main.post { if (eligible(app, trip)) start(app, trip) } },
      { stop() },
    ).update(prefs.active, trip, TripController.sources().car, disconnected, TripLocationService.running)
  }

  fun stop() { main.post { current?.close() } }

  private fun eligible(context: Context, trip: String): Boolean {
    val prefs = CarPrefs(context)
    return prefs.active && prefs.tripId == trip && TripController.sources().car && TripLocationService.running
  }

  private fun start(context: Context, trip: String) {
    current?.close()
    val playback = Playback(context, trip)
    current = playback
    playback.start()
  }

  private class Playback(private val context: Context, private val trip: String) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val lostFocus = AudioManager.OnAudioFocusChangeListener { change ->
      if (change < 0) main.post { close() }
    }
    private var focus: AudioFocusRequest? = null
    private var hasFocus = false
    private var speech: TextToSpeech? = null
    private val deadline = Runnable { close() }

    fun start() {
      main.postDelayed(deadline, 12_000L)
      try {
        speech = TextToSpeech(context) { status -> main.post { ready(status) } }
      } catch (error: RuntimeException) {
        Log.w(TAG, "speech unavailable: ${error.javaClass.simpleName}")
        close()
      }
    }

    private fun ready(status: Int) {
      if (current !== this || !eligible(context, trip) || status != TextToSpeech.SUCCESS) {
        close()
        return
      }
      val tts = speech ?: return close()
      try {
        val language = Locale.forLanguageTag(CarPrefs(context).lang)
        val voices = tts.voices?.toList().orEmpty()
        val selected = selectGreetingVoice(language.language, voices.map {
          GreetingVoice(it.locale.language, it.isNetworkConnectionRequired,
            it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true)
        })
        val voice = selected?.let { voices[it] }
        if (voice == null || tts.setVoice(voice) != TextToSpeech.SUCCESS || audio.mode != AudioManager.MODE_NORMAL) {
          Log.i(TAG, "greeting skipped: no installed voice or audio busy")
          close()
          return
        }
        tts.setAudioAttributes(attrs)
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
          override fun onStart(id: String?) { Log.i(TAG, "connection greeting started") }
          override fun onDone(id: String?) { main.post { close() } }
          override fun onError(id: String?) { main.post { close() } }
        })
        val result = if (Build.VERSION.SDK_INT >= 26) {
          val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs).setOnAudioFocusChangeListener(lostFocus, main).build()
          focus = request
          audio.requestAudioFocus(request)
        } else {
          audio.requestAudioFocus(lostFocus, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        }
        hasFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (!hasFocus || tts.speak(context.carString(R.string.apx_car_connection_greeting), TextToSpeech.QUEUE_FLUSH, null, "connection") != TextToSpeech.SUCCESS) close()
      } catch (error: RuntimeException) {
        Log.w(TAG, "greeting unavailable: ${error.javaClass.simpleName}")
        close()
      }
    }

    fun close() {
      main.removeCallbacks(deadline)
      val tts = speech
      speech = null
      try { tts?.stop() } catch (_: RuntimeException) { }
      try { tts?.shutdown() } catch (_: RuntimeException) { }
      if (hasFocus) {
        hasFocus = false
        try {
          if (Build.VERSION.SDK_INT >= 26) focus?.let { audio.abandonAudioFocusRequest(it) }
          else audio.abandonAudioFocus(lostFocus)
        } catch (error: RuntimeException) {
          Log.w(TAG, "audio cleanup unavailable: ${error.javaClass.simpleName}")
        }
      }
      if (current === this) current = null
    }
  }
}
