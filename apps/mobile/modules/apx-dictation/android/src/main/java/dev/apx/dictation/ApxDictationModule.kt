package dev.apx.dictation

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues

class ApxDictationModule : Module() {
  private var recognition: SpeechRecognizer? = null
  private var active: Int? = null

  override fun definition() = ModuleDefinition {
    Name("ApxDictation")
    Events("words")
    AsyncFunction("start") { session: Int -> start(session) }.runOnQueue(Queues.MAIN)
    AsyncFunction("stop") { session: Int -> if (active == session) recognition?.stopListening() }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancel") { session: Int -> if (active == session) close() }.runOnQueue(Queues.MAIN)
    OnActivityEntersBackground { Handler(Looper.getMainLooper()).post { interrupt() } }
    OnDestroy { Handler(Looper.getMainLooper()).post { close() } }
  }

  private fun start(session: Int): String {
    val context = appContext.reactContext ?: return "unavailable"
    if (Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) return "unavailable"
    if (active != null) return "busy"
    try {
      // The offline preference alone is only a hint. Never construct the general recognizer.
      val engine = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      recognition = engine
      active = session
      engine.setRecognitionListener(object : RecognitionListener {
        override fun onPartialResults(results: Bundle?) = words(session, "partial", text(results))
        override fun onResults(results: Bundle?) = end(session, "final", text(results))
        override fun onError(code: Int) = when (code) {
          SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> end(session, "final")
          SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> end(session, "unavailable")
          SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> end(session, "denied")
          else -> end(session, "error")
        }
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
      })
      engine.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true))
      return "started"
    } catch (_: Exception) {
      close()
      return "unavailable"
    }
  }

  private fun text(results: Bundle?): String =
    results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

  private fun words(session: Int, state: String, text: String) {
    if (active == session) sendEvent("words", mapOf("session" to session, "state" to state, "text" to text))
  }

  private fun end(session: Int, state: String, text: String = "") {
    if (active != session) return
    words(session, state, text)
    close()
  }

  private fun interrupt() { active?.let { end(it, "cancelled") } }

  private fun close() {
    active = null
    val engine = recognition
    recognition = null
    engine?.destroy()
  }
}
